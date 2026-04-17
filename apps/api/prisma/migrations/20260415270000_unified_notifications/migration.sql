-- Unified notification service: new kinds, retry tracking, device tokens, language

-- ---- New NotificationKind values (Postgres enums allow ADD but not DROP) ---

ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'reminder_3_days';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'reminder_1_day';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'reminder_day_of';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'contribution_received';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'payout_sent';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'payout_received_group';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'member_late';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'slot_swap_requested';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'slot_swap_confirmed';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'kyc_approved';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'kyc_rejected';

-- ---- Retry tracking on notifications -------------------------------------

ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "attempts"      INTEGER      NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastAttemptAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "nextAttemptAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "notifications_retry_idx"
  ON "notifications" ("deliveryStatus", "nextAttemptAt")
  WHERE "deliveryStatus" = 'failed';

-- ---- User language preference --------------------------------------------

CREATE TYPE "Language" AS ENUM ('en', 'en_lr', 'kpelle');

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "language" "Language" NOT NULL DEFAULT 'en';

-- ---- device_tokens --------------------------------------------------------

CREATE TABLE "device_tokens" (
    "id"          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId"      UUID         NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "token"       TEXT         NOT NULL UNIQUE,
    "platform"    TEXT         NOT NULL,
    "lastSeenAt"  TIMESTAMP(3) NOT NULL DEFAULT now(),
    "revokedAt"   TIMESTAMP(3),
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX "device_tokens_userId_idx" ON "device_tokens" ("userId");
