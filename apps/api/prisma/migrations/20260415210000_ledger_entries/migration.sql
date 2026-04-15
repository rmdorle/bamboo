-- =============================================================================
-- Ledger transparency layer
-- - ledger_entries: append-only audit log for every financial event
-- - Triggers block UPDATE and DELETE (defense against tampering)
-- - Row-level security restricts SELECTs to group members (defense in depth)
-- =============================================================================

-- CreateEnum
CREATE TYPE "LedgerActionType" AS ENUM (
  'contribution_received',
  'payout_sent',
  'reminder_triggered',
  'slot_swap',
  'round_started',
  'round_completed'
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id"          UUID              PRIMARY KEY DEFAULT gen_random_uuid(),
    "groupId"     UUID              NOT NULL REFERENCES "susu_groups"("id") ON DELETE RESTRICT,
    "memberId"    UUID              REFERENCES "users"("id")                ON DELETE SET NULL,
    "actionType"  "LedgerActionType" NOT NULL,
    "amount"      NUMERIC(12, 2),
    "currency"    "Currency",
    "roundNumber" INTEGER,
    "mobileRef"   TEXT,
    "metadata"    JSONB             NOT NULL DEFAULT '{}'::jsonb,
    "timestamp"   TIMESTAMP(3)      NOT NULL DEFAULT now()
);

CREATE INDEX "ledger_entries_groupId_timestamp_idx"
  ON "ledger_entries" ("groupId", "timestamp");
CREATE INDEX "ledger_entries_groupId_actionType_idx"
  ON "ledger_entries" ("groupId", "actionType");
CREATE INDEX "ledger_entries_groupId_roundNumber_idx"
  ON "ledger_entries" ("groupId", "roundNumber");

-- -----------------------------------------------------------------------------
-- Append-only: block UPDATE and DELETE at the DB level.
-- If a developer tries `prisma.ledgerEntry.update(...)` or `.delete(...)` the
-- trigger raises, surfacing as an error in the caller — no silent tampering.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ledger_entries_reject_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'ledger_entries is append-only; % is not permitted', TG_OP
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_block_update
  BEFORE UPDATE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_reject_mutation();

CREATE TRIGGER ledger_entries_block_delete
  BEFORE DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_reject_mutation();

-- Also block TRUNCATE as a separate statement-level trigger.
CREATE TRIGGER ledger_entries_block_truncate
  BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_entries_reject_mutation();

-- -----------------------------------------------------------------------------
-- Row-level security: members can only see ledger rows from groups they
-- belong to. Enforcement requires the app to set the session variable
-- `app.current_user_id` per request (see lib/prisma.ts withUser()).
--
-- The server role (used by the Prisma migration + internal jobs) bypasses
-- RLS via BYPASSRLS; regular end-user sessions connect through the
-- `bamboo_app_user` role where these policies apply. For environments
-- that connect as a single service role we treat RLS as defense-in-depth
-- on top of the application-layer membership check.
-- -----------------------------------------------------------------------------
ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "susu_groups"    ENABLE ROW LEVEL SECURITY;
ALTER TABLE "group_members"  ENABLE ROW LEVEL SECURITY;

-- Helper that reads the current user id from session settings. Returns NULL
-- when unset, which lets the policies naturally deny by default.
CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS UUID AS $$
DECLARE
  v TEXT;
BEGIN
  v := current_setting('app.current_user_id', TRUE);
  IF v IS NULL OR v = '' THEN RETURN NULL; END IF;
  RETURN v::uuid;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

-- Members see ledger rows for any group they are an active member of.
DROP POLICY IF EXISTS ledger_entries_member_select ON "ledger_entries";
CREATE POLICY ledger_entries_member_select ON "ledger_entries"
  FOR SELECT
  USING (
    "groupId" IN (
      SELECT gm."groupId"
        FROM "group_members" gm
       WHERE gm."userId" = app_current_user_id()
         AND gm."status" = 'active'
    )
  );

-- Members see their own groups (including ones they admin).
DROP POLICY IF EXISTS susu_groups_member_select ON "susu_groups";
CREATE POLICY susu_groups_member_select ON "susu_groups"
  FOR SELECT
  USING (
    "adminId" = app_current_user_id()
    OR "id" IN (
      SELECT gm."groupId"
        FROM "group_members" gm
       WHERE gm."userId" = app_current_user_id()
         AND gm."status" = 'active'
    )
    -- Public marketplace listings remain visible
    OR ("visibility" = 'public' AND "status" = 'forming')
  );

-- Members see group_members rows only for groups they belong to.
DROP POLICY IF EXISTS group_members_member_select ON "group_members";
CREATE POLICY group_members_member_select ON "group_members"
  FOR SELECT
  USING (
    "groupId" IN (
      SELECT gm."groupId"
        FROM "group_members" gm
       WHERE gm."userId" = app_current_user_id()
         AND gm."status" = 'active'
    )
    OR "userId" = app_current_user_id()
  );

-- Inserts and updates are performed by the server role (which will bypass
-- RLS when connecting as a superuser or BYPASSRLS role). Add a permissive
-- policy for INSERTs so dev environments that don't have BYPASSRLS still
-- accept writes from the server.
DROP POLICY IF EXISTS ledger_entries_server_insert ON "ledger_entries";
CREATE POLICY ledger_entries_server_insert ON "ledger_entries"
  FOR INSERT
  WITH CHECK (TRUE);
