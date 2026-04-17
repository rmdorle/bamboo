-- ============================================================================
-- Phase 3 — score recompute queue + profile privacy controls
--
-- What this migration does:
--   1. Adds ProfileVisibility enum (full / tier_only / hidden).
--      Controls what peers see when they look up another user's score.
--
--   2. Adds ScoreRecomputeJobStatus enum (pending / running / completed / failed).
--
--   3. Adds profileVisibility + appearInLookups columns to users.
--      - profileVisibility defaults to 'tier_only' (new-user safe default).
--      - appearInLookups defaults to true (no change to existing discovery).
--
--   4. Creates score_recompute_jobs table: a lightweight Postgres-backed job
--      queue.  One pending job per user is enforced via a partial unique index
--      so enqueueing the same user twice is a no-op / upsert on priority.
--      The worker uses FOR UPDATE SKIP LOCKED for safe concurrent claiming.
--
-- Idempotency: all DDL uses IF NOT EXISTS / IF EXISTS guards so re-running is
-- safe on a partially applied state.
-- ============================================================================

-- -------------------- Enums --------------------

DO $$ BEGIN
  CREATE TYPE "ProfileVisibility" AS ENUM ('full', 'tier_only', 'hidden');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ScoreRecomputeJobStatus" AS ENUM ('pending', 'running', 'completed', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -------------------- users additions --------------------

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "profileVisibility" "ProfileVisibility" NOT NULL DEFAULT 'tier_only',
  ADD COLUMN IF NOT EXISTS "appearInLookups"   BOOLEAN             NOT NULL DEFAULT true;

-- -------------------- score_recompute_jobs --------------------

CREATE TABLE IF NOT EXISTS "score_recompute_jobs" (
  "id"           UUID                      NOT NULL DEFAULT gen_random_uuid(),
  "userId"       UUID                      NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "priority"     INTEGER                   NOT NULL DEFAULT 5,
  "status"       "ScoreRecomputeJobStatus" NOT NULL DEFAULT 'pending',
  "reason"       TEXT                      NOT NULL DEFAULT 'event_triggered',
  "attempts"     INTEGER                   NOT NULL DEFAULT 0,
  "maxAttempts"  INTEGER                   NOT NULL DEFAULT 3,
  "errorMessage" TEXT,
  "enqueuedAt"   TIMESTAMP(3)              NOT NULL DEFAULT now(),
  "startedAt"    TIMESTAMP(3),
  "completedAt"  TIMESTAMP(3),
  "failedAt"     TIMESTAMP(3),

  CONSTRAINT "score_recompute_jobs_pkey" PRIMARY KEY ("id")
);

-- Partial unique index: at most ONE pending job per user.
-- When a second enqueue arrives for the same user, the caller does an
-- UPDATE ... WHERE status='pending' to raise priority instead of inserting
-- a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS "score_recompute_jobs_userId_pending_idx"
  ON "score_recompute_jobs" ("userId")
  WHERE "status" = 'pending';

-- Supporting indexes for the worker's claim query
CREATE INDEX IF NOT EXISTS "score_recompute_jobs_status_priority_idx"
  ON "score_recompute_jobs" ("status", "priority" DESC, "enqueuedAt" ASC);

CREATE INDEX IF NOT EXISTS "score_recompute_jobs_userId_idx"
  ON "score_recompute_jobs" ("userId");

-- -------------------- group_members: nullable payoutPosition --------------------
-- Allow soft-deleted (removed) members to coexist in the same table as active
-- members without violating the (groupId, payoutPosition) unique constraint.
-- Active members still get unique position enforcement via a partial unique index.

-- 1. Drop the old full unique constraint
DROP INDEX IF EXISTS "group_members_groupId_payoutPosition_key";

-- 2. Make payoutPosition nullable (removed members will have their position
--    cleared to NULL so that multiple soft-deletes never conflict)
ALTER TABLE "group_members"
  ALTER COLUMN "payoutPosition" DROP NOT NULL;

-- 3. Partial unique index: uniqueness only applies to active members with
--    a non-null position. This preserves activateGroup semantics (1..N
--    contiguous for active members).
CREATE UNIQUE INDEX IF NOT EXISTS "group_members_active_position_unique"
  ON "group_members" ("groupId", "payoutPosition")
  WHERE "status" = 'active' AND "payoutPosition" IS NOT NULL;

-- -------------------- disburse_payout: recognise 'cured' contributions --------------------
-- 'cured' means: was missed, then paid late. For payout purposes, cured is
-- equivalent to confirmed — the money is in. Update the function to:
--   1. Count 'cured' as paid when checking all-members-paid.
--   2. Transition cured → paid_out in the same sweep as confirmed → paid_out.
--   3. Write completedAt on the round row.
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

  IF v_round."status" = 'completed' THEN
    RAISE EXCEPTION 'disburse_payout: round % already completed', v_round."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- All active members must have confirmed or cured ('cured' = paid late)
  SELECT COUNT(*) INTO v_members_total
    FROM "group_members" gm
   WHERE gm."groupId" = p_group_id
     AND gm."status" = 'active';

  SELECT COUNT(*) INTO v_paid_count
    FROM "contributions" c
   WHERE c."roundId" = v_round."id"
     AND c."status" IN ('confirmed', 'cured', 'paid_out');

  IF v_paid_count < v_members_total THEN
    RAISE EXCEPTION
      'disburse_payout: not all members paid (% of %)', v_paid_count, v_members_total
      USING ERRCODE = 'check_violation';
  END IF;

  -- Forward-only: confirmed|cured → paid_out
  UPDATE "contributions"
     SET "status" = 'paid_out'
   WHERE "roundId" = v_round."id"
     AND "status" IN ('confirmed', 'cured');

  -- Mark round completed with timestamp
  UPDATE "susu_rounds"
     SET "status" = 'completed',
         "completedAt" = now()
   WHERE "id" = v_round."id";

  -- Advance group pointer: activate next pending round, or complete the group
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
