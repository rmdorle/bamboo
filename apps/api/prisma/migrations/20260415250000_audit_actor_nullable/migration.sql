-- Make audit_logs.actorId nullable so pre-login and system events can be audited
-- without violating the FK to users. Existing rows keep their actor; future
-- rows from webhooks, auth events, cron jobs, and the payout engine may pass
-- NULL instead of a sentinel UUID.

ALTER TABLE "audit_logs"
  DROP CONSTRAINT "audit_logs_actorId_fkey";

ALTER TABLE "audit_logs"
  ALTER COLUMN "actorId" DROP NOT NULL;

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "audit_logs_action_createdAt_idx"
  ON "audit_logs" ("action", "createdAt");
