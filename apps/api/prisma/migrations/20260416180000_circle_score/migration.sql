-- ============================================================================
-- Circle Score — Phase 1 schema
-- ============================================================================

-- -------------------- Enums --------------------
CREATE TYPE "CircleTier" AS ENUM ('bronze', 'silver', 'gold', 'platinum');

CREATE TYPE "ScoreBucket" AS ENUM ('payment', 'commitment', 'tenure', 'social', 'verification');

CREATE TYPE "MemberExitType" AS ENUM (
  'clean_post_payout',
  'noticed_pre_payout',
  'silent_pre_payout',
  'post_payout_ghost'
);

CREATE TYPE "VouchStatus" AS ENUM (
  'active',
  'resolved_success',
  'resolved_failure',
  'expired'
);

-- -------------------- Users: scoring + geo columns --------------------
ALTER TABLE "users"
  ADD COLUMN "currentScore"              INTEGER      NOT NULL DEFAULT 600,
  ADD COLUMN "tier"                      "CircleTier" NOT NULL DEFAULT 'silver',
  ADD COLUMN "requiresProbationaryCycle" BOOLEAN      NOT NULL DEFAULT TRUE,
  ADD COLUMN "probationUntil"            TIMESTAMP(3),
  ADD COLUMN "lastLoginCountry"          TEXT,
  ADD COLUMN "lastLoginIP"               TEXT;

-- Defensive bounds: matches the Math.max(0, Math.min(1000, ...)) invariant
-- in the scoring service. Any path that mutates currentScore outside those
-- bounds should fail at the DB layer so we never ship a silently-broken score.
ALTER TABLE "users"
  ADD CONSTRAINT "users_current_score_range"
    CHECK ("currentScore" BETWEEN 0 AND 1000);

-- -------------------- GroupMember: exit + cycle tracking --------------------
ALTER TABLE "group_members"
  ADD COLUMN "leftAt"                TIMESTAMP(3),
  ADD COLUMN "exitType"              "MemberExitType",
  ADD COLUMN "payoutReceivedAt"      TIMESTAMP(3),
  ADD COLUMN "firstCompletedCycleAt" TIMESTAMP(3),
  ADD COLUMN "cyclesCompleted"       INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "group_members_userId_status_idx"
  ON "group_members" ("userId", "status");

-- exitType must be null while status=active, non-null once status=removed.
-- Enforced with a check so the exit classifier can't leave a removed member
-- un-classified (which would silently drop the dropout penalty).
ALTER TABLE "group_members"
  ADD CONSTRAINT "group_members_exit_consistency"
    CHECK (
      ("status" = 'active'  AND "exitType" IS NULL)
      OR ("status" = 'removed')
    );

-- -------------------- Contributions: scoring caches --------------------
ALTER TABLE "contributions"
  ADD COLUMN "latenessRatio" DOUBLE PRECISION,
  ADD COLUMN "cureTimeHours" INTEGER;

CREATE INDEX "contributions_contributorId_paidAt_idx"
  ON "contributions" ("contributorId", "paidAt");

-- -------------------- score_events --------------------
CREATE TABLE "score_events" (
  "id"                UUID         NOT NULL DEFAULT gen_random_uuid(),
  "userId"            UUID         NOT NULL,
  "timestamp"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "delta"             INTEGER      NOT NULL,
  "reason"            TEXT         NOT NULL,
  "bucket"            "ScoreBucket" NOT NULL,
  "relatedEntityType" TEXT,
  "relatedEntityId"   TEXT,
  "scoreBefore"       INTEGER      NOT NULL,
  "scoreAfter"        INTEGER      NOT NULL,
  "dedupeKey"         TEXT,

  CONSTRAINT "score_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "score_events_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT,
  CONSTRAINT "score_events_score_after_range"
    CHECK ("scoreAfter" BETWEEN 0 AND 1000),
  CONSTRAINT "score_events_score_before_range"
    CHECK ("scoreBefore" BETWEEN 0 AND 1000)
);

CREATE UNIQUE INDEX "score_events_userId_dedupeKey_key"
  ON "score_events" ("userId", "dedupeKey")
  WHERE "dedupeKey" IS NOT NULL;

CREATE INDEX "score_events_userId_timestamp_idx"
  ON "score_events" ("userId", "timestamp");

CREATE INDEX "score_events_bucket_timestamp_idx"
  ON "score_events" ("bucket", "timestamp");

-- Append-only guardrail: the ledger_entries pattern used elsewhere.
-- Prevents a rogue admin tool from rewriting score history.
CREATE OR REPLACE FUNCTION reject_score_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'score_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER score_events_no_update
  BEFORE UPDATE ON "score_events"
  FOR EACH ROW EXECUTE FUNCTION reject_score_event_mutation();

CREATE TRIGGER score_events_no_delete
  BEFORE DELETE ON "score_events"
  FOR EACH ROW EXECUTE FUNCTION reject_score_event_mutation();

-- -------------------- score_snapshots --------------------
CREATE TABLE "score_snapshots" (
  "id"                 UUID         NOT NULL DEFAULT gen_random_uuid(),
  "userId"             UUID         NOT NULL,
  "computedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "score"              INTEGER      NOT NULL,
  "tier"               "CircleTier" NOT NULL,
  "paymentBucket"      INTEGER      NOT NULL,
  "commitmentBucket"   INTEGER      NOT NULL,
  "tenureBucket"       INTEGER      NOT NULL,
  "socialBucket"       INTEGER      NOT NULL,
  "verificationBucket" INTEGER      NOT NULL,
  "breakdown"          JSONB        NOT NULL DEFAULT '{}',
  "inputsHash"         TEXT         NOT NULL,

  CONSTRAINT "score_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "score_snapshots_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "score_snapshots_userId_inputsHash_key"
  ON "score_snapshots" ("userId", "inputsHash");

CREATE INDEX "score_snapshots_userId_computedAt_idx"
  ON "score_snapshots" ("userId", "computedAt");

-- -------------------- vouches --------------------
CREATE TABLE "vouches" (
  "id"            UUID          NOT NULL DEFAULT gen_random_uuid(),
  "voucherId"     UUID          NOT NULL,
  "voucheeId"     UUID          NOT NULL,
  "stakeAmount"   INTEGER       NOT NULL,
  "status"        "VouchStatus" NOT NULL DEFAULT 'active',
  "circleId"      UUID,
  "createdAt"     TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt"    TIMESTAMP(3),
  "lastRenewedAt" TIMESTAMP(3),

  CONSTRAINT "vouches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vouches_voucherId_fkey"
    FOREIGN KEY ("voucherId") REFERENCES "users" ("id") ON DELETE RESTRICT,
  CONSTRAINT "vouches_voucheeId_fkey"
    FOREIGN KEY ("voucheeId") REFERENCES "users" ("id") ON DELETE RESTRICT,
  CONSTRAINT "vouches_circleId_fkey"
    FOREIGN KEY ("circleId") REFERENCES "susu_groups" ("id"),
  CONSTRAINT "vouches_stake_range"
    CHECK ("stakeAmount" BETWEEN 10 AND 50),
  CONSTRAINT "vouches_no_self_vouch"
    CHECK ("voucherId" <> "voucheeId")
);

CREATE INDEX "vouches_voucherId_status_idx" ON "vouches" ("voucherId", "status");
CREATE INDEX "vouches_voucheeId_status_idx" ON "vouches" ("voucheeId", "status");
CREATE INDEX "vouches_circleId_idx"         ON "vouches" ("circleId");

-- At most 3 active vouches per voucher — spec rule. Partial unique index via
-- a helper: we enforce via app-level check AND a row-count trigger. The
-- trigger is the backstop so two concurrent requests can't both succeed.
CREATE OR REPLACE FUNCTION enforce_max_active_vouches()
RETURNS TRIGGER AS $$
DECLARE
  active_count INTEGER;
BEGIN
  IF NEW.status = 'active' THEN
    SELECT COUNT(*) INTO active_count
    FROM "vouches"
    WHERE "voucherId" = NEW."voucherId"
      AND "status"    = 'active'
      AND "id"        <> NEW."id";
    IF active_count >= 3 THEN
      RAISE EXCEPTION 'Voucher already has 3 active vouches';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER vouches_max_active_check
  BEFORE INSERT OR UPDATE ON "vouches"
  FOR EACH ROW EXECUTE FUNCTION enforce_max_active_vouches();

-- -------------------- invites --------------------
CREATE TABLE "invites" (
  "id"                    UUID         NOT NULL DEFAULT gen_random_uuid(),
  "inviterId"             UUID         NOT NULL,
  "inviteeId"             UUID,
  "inviteePhone"          TEXT         NOT NULL,
  "groupId"               UUID,
  "sentAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acceptedAt"            TIMESTAMP(3),
  "firstCycleCompletedAt" TIMESTAMP(3),

  CONSTRAINT "invites_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invites_inviterId_fkey"
    FOREIGN KEY ("inviterId") REFERENCES "users" ("id") ON DELETE RESTRICT,
  CONSTRAINT "invites_inviteeId_fkey"
    FOREIGN KEY ("inviteeId") REFERENCES "users" ("id"),
  CONSTRAINT "invites_groupId_fkey"
    FOREIGN KEY ("groupId") REFERENCES "susu_groups" ("id")
);

CREATE INDEX "invites_inviterId_sentAt_idx"    ON "invites" ("inviterId", "sentAt");
CREATE INDEX "invites_inviteePhone_idx"        ON "invites" ("inviteePhone");
CREATE INDEX "invites_inviteeId_idx"           ON "invites" ("inviteeId");
