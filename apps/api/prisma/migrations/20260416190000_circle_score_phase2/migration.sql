-- ============================================================================
-- Circle Score Phase 2 — schema additions
--
-- What this migration does:
--   1. Adds `missed` and `cured` values to ContributionStatus enum so the
--      scoring service can reason about payment outcomes without ambiguous
--      inference from latenessRatio + null checks.
--
--   2. Adds `completedAt` to SusuRound so tenure / rolling-activity
--      calculations use the actual close time, not the scheduled dueDate.
--      Existing completed rounds are backfilled with dueDate as the best-
--      available approximation (documented assumption: close time ≈ dueDate
--      for historical rounds since no updatedAt exists on this table).
--
-- What this migration does NOT do:
--   Backfilling ContributionStatus rows to 'missed'/'cured' requires the new
--   enum values to be committed before the UPDATE can reference them
--   (PostgreSQL constraint: new enum values are not visible within the same
--   transaction they were added in PG < 14; for safety we always separate them).
--   Run  apps/api/src/scripts/backfillPhase2.ts  after applying this migration.
-- ============================================================================

-- -------------------- ContributionStatus extensions --------------------

-- pending  → confirmed  (paid on / within grace period)
-- pending  → missed     (NEW: grace window elapsed, no payment)
-- missed   → cured      (NEW: late payment finally made, cureTimeHours recorded)
-- confirmed | cured → paid_out  (existing behaviour, unchanged)
ALTER TYPE "ContributionStatus" ADD VALUE IF NOT EXISTS 'missed';
ALTER TYPE "ContributionStatus" ADD VALUE IF NOT EXISTS 'cured';

-- -------------------- SusuRound.completedAt --------------------

ALTER TABLE "susu_rounds"
  ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);

-- Backfill historical completed rounds.
-- SAFE: this UPDATE does not reference any new enum values, so it runs
-- in the same transaction without the new-value-visibility restriction.
-- Assumption: for historical data dueDate ≈ actual close time.
UPDATE "susu_rounds"
  SET "completedAt" = "dueDate"
  WHERE "status" = 'completed'
    AND "completedAt" IS NULL;
