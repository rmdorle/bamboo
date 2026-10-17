-- Tola Wallet rail: which rail carried each money movement, plus the event
-- store and stream cursor for the Tola Events API.

ALTER TABLE "contributions"    ADD COLUMN "providerRail" TEXT,
                               ADD COLUMN "providerRequestedAt" TIMESTAMP(3);
ALTER TABLE "payouts"          ADD COLUMN "rail" TEXT;
ALTER TABLE "direct_transfers" ADD COLUMN "collectionRail" TEXT,
                               ADD COLUMN "disbursementRail" TEXT,
                               ADD COLUMN "disbursementRequestedAt" TIMESTAMP(3);

CREATE TABLE "provider_events" (
  "id"                UUID         NOT NULL,
  "provider"          TEXT         NOT NULL,
  "reference"         TEXT         NOT NULL,
  "eventId"           TEXT,
  "type"              TEXT         NOT NULL,
  "customerReference" TEXT,
  "sourceReference"   TEXT,
  "operatorReference" TEXT,
  "channel"           TEXT,
  "msisdn"            TEXT,
  "success"           BOOLEAN      NOT NULL,
  "amountMinor"       INTEGER,
  "currency"          TEXT,
  "errorCode"         INTEGER,
  "errorMessage"      TEXT,
  "occurredAt"        TIMESTAMP(3),
  "payload"           JSONB        NOT NULL,
  "receivedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt"       TIMESTAMP(3),
  "outcome"           TEXT,
  CONSTRAINT "provider_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "provider_events_provider_reference_key" ON "provider_events"("provider", "reference");
CREATE INDEX "provider_events_provider_customerReference_idx" ON "provider_events"("provider", "customerReference");
CREATE INDEX "provider_events_processedAt_idx" ON "provider_events"("processedAt");

CREATE TABLE "provider_cursors" (
  "key"            TEXT         NOT NULL,
  "value"          TEXT         NOT NULL DEFAULT '',
  "leaseOwner"     TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "provider_cursors_pkey" PRIMARY KEY ("key")
);
