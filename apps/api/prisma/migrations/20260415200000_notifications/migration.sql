-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('sms', 'push', 'whatsapp');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM (
  'reminder_72h',
  'reminder_24h',
  'reminder_dueday',
  'late_flagged',
  'late_broadcast'
);

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('queued', 'sent', 'failed');

-- CreateTable
CREATE TABLE "notifications" (
    "id"             UUID                         PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId"         UUID                         NOT NULL REFERENCES "users"("id")        ON DELETE RESTRICT,
    "groupId"        UUID                         REFERENCES "susu_groups"("id")           ON DELETE SET NULL,
    "roundId"        UUID                         REFERENCES "susu_rounds"("id")           ON DELETE SET NULL,
    "contributionId" UUID,
    "kind"           "NotificationKind"           NOT NULL,
    "channel"        "NotificationChannel"        NOT NULL DEFAULT 'sms',
    "deliveryStatus" "NotificationDeliveryStatus" NOT NULL DEFAULT 'queued',
    "message"        TEXT                         NOT NULL,
    "errorMessage"   TEXT,
    "sentAt"         TIMESTAMP(3),
    "createdAt"      TIMESTAMP(3)                 NOT NULL DEFAULT now()
);

-- Idempotency: one notification of a given kind per (user, round).
-- The late_broadcast kind scopes per (recipient user, round) so every member
-- receives exactly one broadcast per late contributor per round — the round
-- id uniquely identifies both.
CREATE UNIQUE INDEX "notifications_userId_roundId_kind_key"
  ON "notifications" ("userId", "roundId", "kind");

CREATE INDEX "notifications_kind_createdAt_idx"
  ON "notifications" ("kind", "createdAt");

CREATE INDEX "notifications_deliveryStatus_idx"
  ON "notifications" ("deliveryStatus");
