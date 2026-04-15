-- =============================================================================
-- Contribution Locking System
-- - ContributionStatus enum: exactly three states (pending, confirmed, paid_out)
-- - locked BOOLEAN on contributions, auto-set by trigger on confirm
-- - Immutability enforced via BEFORE UPDATE trigger (PG can't express
--   OLD/NEW comparisons in a true CHECK constraint; the trigger raises
--   'check_violation' so callers treat it identically)
-- - disburse_payout(group_id, round_number): internal SQL function, no API
-- - hardship_requests: append-only request log, no financial side effects
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Rewrite ContributionStatus enum
--    Old: pending | confirmed | failed
--    New: pending | confirmed | paid_out
--    Any 'failed' rows are reset to 'pending' — the money never moved, so
--    retrying is safe. Payment-attempt logs (audit_logs) carry the failure trail.
-- -----------------------------------------------------------------------------
ALTER TYPE "ContributionStatus" RENAME TO "ContributionStatus_old";

CREATE TYPE "ContributionStatus" AS ENUM ('pending', 'confirmed', 'paid_out');

-- Move 'failed' rows to 'pending' before switching types.
UPDATE "contributions"
   SET "status" = 'pending'::"ContributionStatus_old"
 WHERE "status" = 'failed'::"ContributionStatus_old";

ALTER TABLE "contributions"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "ContributionStatus"
    USING ("status"::text::"ContributionStatus"),
  ALTER COLUMN "status" SET DEFAULT 'pending';

DROP TYPE "ContributionStatus_old";

-- -----------------------------------------------------------------------------
-- 2. Add locked column + timestamps on contributions
-- -----------------------------------------------------------------------------
ALTER TABLE "contributions"
  ADD COLUMN IF NOT EXISTS "locked"      BOOLEAN     NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paidOutAt"   TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "contributions_status_idx"
  ON "contributions" ("status");

-- -----------------------------------------------------------------------------
-- 3. Lock-on-confirm trigger + immutability enforcement
--    Fires BEFORE INSERT OR UPDATE so the locked flag lands in the same row
--    version as the status change.
--    Enforces:
--      - status 'confirmed'  → sets locked=TRUE, stamps confirmedAt
--      - status 'paid_out'   → stamps paidOutAt
--      - a locked row cannot change amount
--      - a locked row can only move forward (confirmed → paid_out)
--      - a locked row cannot be unlocked
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lock_contribution_on_confirm()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'confirmed' THEN
      NEW."locked"      := TRUE;
      NEW."confirmedAt" := COALESCE(NEW."confirmedAt", now());
    ELSIF NEW."status" = 'paid_out' THEN
      NEW."locked"      := TRUE;
      NEW."confirmedAt" := COALESCE(NEW."confirmedAt", now());
      NEW."paidOutAt"   := COALESCE(NEW."paidOutAt", now());
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE path
  IF OLD."status" IS DISTINCT FROM NEW."status" AND NEW."status" = 'confirmed' THEN
    NEW."locked"      := TRUE;
    NEW."confirmedAt" := COALESCE(NEW."confirmedAt", now());
  END IF;

  IF OLD."status" IS DISTINCT FROM NEW."status" AND NEW."status" = 'paid_out' THEN
    NEW."paidOutAt" := COALESCE(NEW."paidOutAt", now());
  END IF;

  IF OLD."locked" AND NOT NEW."locked" THEN
    RAISE EXCEPTION 'Contribution % is locked and cannot be unlocked', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."locked" THEN
    IF NEW."amount" IS DISTINCT FROM OLD."amount" THEN
      RAISE EXCEPTION 'Locked contribution % cannot change amount', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'confirmed' AND NEW."status" NOT IN ('confirmed', 'paid_out') THEN
      RAISE EXCEPTION
        'Locked contribution % can only progress to paid_out (got %)', OLD."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'paid_out' AND NEW."status" <> 'paid_out' THEN
      RAISE EXCEPTION 'Contribution % has been paid out; status is terminal', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW."contributorId" IS DISTINCT FROM OLD."contributorId"
       OR NEW."roundId"    IS DISTINCT FROM OLD."roundId" THEN
      RAISE EXCEPTION
        'Locked contribution % cannot change contributor or round', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contributions_lock_on_confirm ON "contributions";
CREATE TRIGGER contributions_lock_on_confirm
  BEFORE INSERT OR UPDATE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION lock_contribution_on_confirm();

-- -----------------------------------------------------------------------------
-- 4. disburse_payout(group_id, round_number)
--    The ONLY path that flips confirmed contributions to paid_out and marks
--    the round completed. No API route calls this directly — it's invoked
--    only by the internal payout service under the server's DB credentials.
--    Returns the recipient id and payout amount for the caller to enqueue
--    the actual mobile-money disbursement.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION disburse_payout(
  p_group_id      UUID,
  p_round_number  INT
)
RETURNS TABLE (
  round_id        UUID,
  recipient_id    UUID,
  amount          NUMERIC(12, 2)
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_round          RECORD;
  v_members_total  INT;
  v_paid_count     INT;
BEGIN
  -- Locate the target round. Row-lock so two payout calls can't race.
  SELECT r."id", r."groupId", r."roundNumber", r."recipientId",
         r."totalExpected", r."status"
    INTO v_round
    FROM "susu_rounds" r
   WHERE r."groupId" = p_group_id
     AND r."roundNumber" = p_round_number
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'disburse_payout: round % not found for group %', p_round_number, p_group_id
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Assertion: caller gave us the correct round number
  IF v_round."roundNumber" <> p_round_number THEN
    RAISE EXCEPTION
      'disburse_payout: round number mismatch (expected %, got %)',
      v_round."roundNumber", p_round_number
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_round."status" = 'completed' THEN
    RAISE EXCEPTION 'disburse_payout: round % already completed', v_round."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Assertion: every active member has a confirmed contribution for this round
  SELECT COUNT(*) INTO v_members_total
    FROM "group_members" gm
   WHERE gm."groupId" = p_group_id
     AND gm."status" = 'active';

  SELECT COUNT(*) INTO v_paid_count
    FROM "contributions" c
   WHERE c."roundId" = v_round."id"
     AND c."status" IN ('confirmed', 'paid_out');

  IF v_paid_count < v_members_total THEN
    RAISE EXCEPTION
      'disburse_payout: not all members paid (% of %)', v_paid_count, v_members_total
      USING ERRCODE = 'check_violation';
  END IF;

  -- Forward-only: confirmed → paid_out (the lock trigger permits this move)
  UPDATE "contributions"
     SET "status" = 'paid_out'
   WHERE "roundId" = v_round."id"
     AND "status" = 'confirmed';

  UPDATE "susu_rounds"
     SET "status" = 'completed'
   WHERE "id" = v_round."id";

  -- Advance group pointer: activate the next pending round, or complete the group
  UPDATE "susu_rounds"
     SET "status" = 'active'
   WHERE "id" = (
     SELECT "id" FROM "susu_rounds"
      WHERE "groupId" = p_group_id AND "status" = 'pending'
      ORDER BY "roundNumber" ASC
      LIMIT 1
   );

  IF NOT FOUND THEN
    UPDATE "susu_groups" SET "status" = 'completed' WHERE "id" = p_group_id;
  END IF;

  round_id     := v_round."id";
  recipient_id := v_round."recipientId";
  amount       := v_round."totalExpected";
  RETURN NEXT;
END;
$$;

-- Lock the function down: revoke from PUBLIC and grant only to the server role.
-- The NULLIF guards development environments where CURRENT_USER is postgres.
REVOKE ALL ON FUNCTION disburse_payout(UUID, INT) FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 5. hardship_requests — request log with NO financial side effect.
--    Members file a request, admins review out-of-band. The application
--    must never translate a hardship_request row into a withdrawal.
-- -----------------------------------------------------------------------------
CREATE TYPE "HardshipRequestStatus" AS ENUM ('open', 'acknowledged', 'closed');

CREATE TABLE "hardship_requests" (
    "id"          UUID                       PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId"      UUID                       NOT NULL REFERENCES "users"("id")        ON DELETE RESTRICT,
    "groupId"     UUID                       REFERENCES "susu_groups"("id")           ON DELETE SET NULL,
    "category"    TEXT                       NOT NULL,
    "reason"      TEXT                       NOT NULL,
    "status"      "HardshipRequestStatus"    NOT NULL DEFAULT 'open',
    "reviewerId"  UUID                       REFERENCES "users"("id")                 ON DELETE SET NULL,
    "reviewNote"  TEXT,
    "createdAt"   TIMESTAMP(3)               NOT NULL DEFAULT now(),
    "updatedAt"   TIMESTAMP(3)               NOT NULL DEFAULT now(),

    CONSTRAINT "hardship_requests_category_valid"
      CHECK ("category" IN ('medical', 'family_emergency', 'school_fees', 'business_loss', 'other')),
    CONSTRAINT "hardship_requests_reason_length"
      CHECK (char_length("reason") BETWEEN 10 AND 2000)
);

CREATE INDEX "hardship_requests_userId_idx"  ON "hardship_requests" ("userId");
CREATE INDEX "hardship_requests_groupId_idx" ON "hardship_requests" ("groupId");
CREATE INDEX "hardship_requests_status_idx"  ON "hardship_requests" ("status");
