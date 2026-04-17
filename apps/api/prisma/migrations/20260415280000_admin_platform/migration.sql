-- Internal admin platform: separate admin_users table, admin_audit_log,
-- suspend/pause flags on users and susu_groups.

CREATE TYPE "AdminRole" AS ENUM ('super_admin', 'reviewer');

CREATE TABLE "admin_users" (
    "id"            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "email"         TEXT         NOT NULL UNIQUE,
    "name"          TEXT         NOT NULL,
    "role"          "AdminRole"  NOT NULL,
    "passwordHash"  TEXT         NOT NULL,
    "lastLoginAt"   TIMESTAMP(3),
    "disabledAt"    TIMESTAMP(3),
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE TABLE "admin_audit_log" (
    "id"         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "adminId"    UUID         NOT NULL REFERENCES "admin_users"("id") ON DELETE RESTRICT,
    "action"     TEXT         NOT NULL,
    "targetType" TEXT         NOT NULL,
    "targetId"   TEXT         NOT NULL,
    "ipAddress"  TEXT,
    "userAgent"  TEXT,
    "metadata"   JSONB        NOT NULL DEFAULT '{}'::jsonb,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX "admin_audit_log_adminId_createdAt_idx" ON "admin_audit_log" ("adminId", "createdAt");
CREATE INDEX "admin_audit_log_action_createdAt_idx"  ON "admin_audit_log" ("action", "createdAt");

-- User suspension
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "suspendedAt"   TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "suspendReason" TEXT;

-- Group pause
ALTER TABLE "susu_groups"
  ADD COLUMN IF NOT EXISTS "pausedAt"    TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pauseReason" TEXT;

-- Block new contributions / payouts on paused groups at the DB level.
CREATE OR REPLACE FUNCTION reject_on_paused_group()
RETURNS TRIGGER AS $$
DECLARE
  v_paused_at TIMESTAMP(3);
  v_group_id  UUID;
BEGIN
  IF TG_TABLE_NAME = 'contributions' THEN
    SELECT r."groupId" INTO v_group_id FROM "susu_rounds" r WHERE r."id" = NEW."roundId";
    SELECT "pausedAt" INTO v_paused_at FROM "susu_groups" WHERE "id" = v_group_id;
  ELSIF TG_TABLE_NAME = 'group_members' THEN
    SELECT "pausedAt" INTO v_paused_at FROM "susu_groups" WHERE "id" = NEW."groupId";
  END IF;

  IF v_paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'Group is paused by admin; cannot create %', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contributions_reject_paused ON "contributions";
DROP TRIGGER IF EXISTS group_members_reject_paused ON "group_members";

CREATE TRIGGER "0_contributions_reject_paused"
  BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION reject_on_paused_group();

CREATE TRIGGER "0_group_members_reject_paused"
  BEFORE INSERT ON "group_members"
  FOR EACH ROW EXECUTE FUNCTION reject_on_paused_group();

-- Suspended users can't create new contributions either.
CREATE OR REPLACE FUNCTION reject_on_suspended_user()
RETURNS TRIGGER AS $$
DECLARE
  v_suspended TIMESTAMP(3);
BEGIN
  SELECT "suspendedAt" INTO v_suspended FROM "users" WHERE "id" = NEW."contributorId";
  IF v_suspended IS NOT NULL THEN
    RAISE EXCEPTION 'User is suspended; cannot create contribution'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contributions_reject_suspended ON "contributions";
CREATE TRIGGER "0_contributions_reject_suspended"
  BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION reject_on_suspended_user();
