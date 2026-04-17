-- ============================================================================
-- Exit Classification — relax group_members_exit_consistency CHECK
--
-- This migration is a follow-on to 20260417200000_exit_classification.
-- It must run in a separate transaction because PostgreSQL does not allow
-- newly-added enum values (post_payout_warning, post_payout_drift) to be
-- referenced in the same transaction that ADD VALUE'd them.
-- ============================================================================

-- Original rule: active members must have exitType IS NULL.
-- New rule: active members may also have warning/drift/ghost exit types
--   because the classifier can flag a still-active member who received payout
--   and is accumulating missed payments (they haven't been formally removed yet).
--
-- Removed members can still have any exit type (no restriction).

ALTER TABLE "group_members"
  DROP CONSTRAINT "group_members_exit_consistency";

ALTER TABLE "group_members"
  ADD CONSTRAINT "group_members_exit_consistency"
    CHECK (
      (
        "status" = 'active'
        AND (
          "exitType" IS NULL
          OR "exitType" IN (
            'post_payout_warning',
            'post_payout_drift',
            'post_payout_ghost'
          )
        )
      )
      OR "status" = 'removed'
    );
