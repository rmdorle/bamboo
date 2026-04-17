-- ============================================================================
-- Exit Classification — Sub-phase 3A schema
--
-- What this migration does:
--   1. Extends MemberExitType with two reversible warning values so the
--      classifier can track active members who received payout and are
--      accumulating missed payments (pre-ghost escalation path).
--   2. Creates the CommunicationType enum and communication_events table so
--      the classifier can distinguish a "silent" ghost from a member who
--      communicated about a delay.
--   3. Adds exit classification tracking columns to group_members:
--        exitClassifiedAt, exitClassifiedBy, exitPenaltyApplied,
--        exitPenaltyReversibleUntil
--   4. Relaxes the group_members_exit_consistency CHECK to allow warning/
--      drift/ghost exit types on still-active members (received payout,
--      accumulating misses, not yet formally removed).
-- ============================================================================

-- ============================================================================
-- 1. Extend MemberExitType
-- ============================================================================
--
-- These two new values represent intermediate states on the post-payout ghost
-- escalation path.  They may appear on active members (leftAt IS NULL) as well
-- as removed members.
--
-- Penalty gradient:
--   post_payout_warning  (-30, reversible on cure)
--   post_payout_drift    (-80, reversible on cure)
--   post_payout_ghost    (-200, permanent)   ← already in enum
ALTER TYPE "MemberExitType" ADD VALUE IF NOT EXISTS 'post_payout_warning';
ALTER TYPE "MemberExitType" ADD VALUE IF NOT EXISTS 'post_payout_drift';


-- ============================================================================
-- 2. CommunicationType enum + communication_events table
-- ============================================================================

CREATE TYPE "CommunicationType" AS ENUM (
  'in_app_message',
  'leave_flow',
  'organizer_report',
  'admin_external'
);

-- Each row records a single communication act between a user and a group.
-- The classifier checks for communication_events between a missed payment's
-- dueDate and the next period's dueDate; any event in that window prevents
-- the miss from counting toward ghost escalation.
--
-- recordedBy is NULL when the event is system-generated (e.g. leave_flow
-- triggered by the app).  It is set to the organizer or admin id when
-- they manually record an external contact (organizer_report, admin_external).
CREATE TABLE "communication_events" (
  "id"         UUID                NOT NULL DEFAULT gen_random_uuid(),
  "userId"     UUID                NOT NULL,
  "groupId"    UUID                NOT NULL,
  "type"       "CommunicationType" NOT NULL,
  "content"    TEXT,
  "recordedBy" UUID,
  "createdAt"  TIMESTAMP(3)        NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "communication_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "communication_events_userId_fkey"
    FOREIGN KEY ("userId")     REFERENCES "users"       ("id") ON DELETE RESTRICT,
  CONSTRAINT "communication_events_groupId_fkey"
    FOREIGN KEY ("groupId")    REFERENCES "susu_groups" ("id") ON DELETE RESTRICT,
  CONSTRAINT "communication_events_recordedBy_fkey"
    FOREIGN KEY ("recordedBy") REFERENCES "users"       ("id") ON DELETE SET NULL
);

-- Primary query pattern: find communications for a (userId, groupId) pair in
-- a date range — used by the classifier for each missed-payment window.
CREATE INDEX "communication_events_userId_groupId_createdAt_idx"
  ON "communication_events" ("userId", "groupId", "createdAt");

-- Secondary: list all communications in a group for admin/organizer view.
CREATE INDEX "communication_events_groupId_createdAt_idx"
  ON "communication_events" ("groupId", "createdAt");


-- ============================================================================
-- 3. GroupMember — exit classification tracking columns
-- ============================================================================
--
-- exitClassifiedAt:            When the current exitType was assigned.  NULL
--                              means no classification has been applied yet.
-- exitClassifiedBy:            The user id that applied the classification.
--                              NULL = automatic (cron job). Non-null = manual
--                              override (organizer or admin).
-- exitPenaltyApplied:          The penalty delta actually written as a
--                              ScoreEvent at classification time.  Used for
--                              reversal: inverse ScoreEvent = -exitPenaltyApplied.
-- exitPenaltyReversibleUntil:  NULL means permanent (post_payout_ghost) or no
--                              penalty yet.  Set to now + cure_window for
--                              warning/drift so the reversal job can clean up
--                              expired reversals.

ALTER TABLE "group_members"
  ADD COLUMN "exitClassifiedAt"            TIMESTAMP(3),
  ADD COLUMN "exitClassifiedBy"            UUID,
  ADD COLUMN "exitPenaltyApplied"          INTEGER      NOT NULL DEFAULT 0,
  ADD COLUMN "exitPenaltyReversibleUntil"  TIMESTAMP(3);

-- FK for exitClassifiedBy — null-able, so ON DELETE SET NULL is appropriate.
ALTER TABLE "group_members"
  ADD CONSTRAINT "group_members_exitClassifiedBy_fkey"
    FOREIGN KEY ("exitClassifiedBy") REFERENCES "users" ("id") ON DELETE SET NULL;


-- NOTE: The group_members_exit_consistency CHECK constraint is relaxed in
-- migration 20260417200001_exit_classification_check (separate transaction
-- required — PostgreSQL cannot use newly-added enum values in the same
-- transaction that ADD VALUE'd them).
