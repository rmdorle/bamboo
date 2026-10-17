-- Payment reconciliation: provider status on contributions and direct
-- transfers, and disbursement tracking on payouts.

ALTER TYPE "PayoutStatus" ADD VALUE IF NOT EXISTS 'processing' AFTER 'pending';

-- contributions
ALTER TABLE "contributions"
  ADD COLUMN "providerStatus"     TEXT,
  ADD COLUMN "providerTxnId"      TEXT,
  ADD COLUMN "providerVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "providerCheckedAt"  TIMESTAMP(3),
  ADD COLUMN "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "contributions_transactionRef_idx" ON "contributions"("transactionRef");

-- direct_transfers
ALTER TABLE "direct_transfers"
  ADD COLUMN "providerStatus"       TEXT,
  ADD COLUMN "disbursementRef"      TEXT,
  ADD COLUMN "disbursementAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failureReason"        TEXT;

CREATE UNIQUE INDEX "direct_transfers_disbursementRef_key" ON "direct_transfers"("disbursementRef");
CREATE INDEX "direct_transfers_transactionRef_idx" ON "direct_transfers"("transactionRef");

-- payouts
ALTER TABLE "payouts"
  ADD COLUMN "currency"        "Currency",
  ADD COLUMN "provider"        TEXT,
  ADD COLUMN "recipientMsisdn" TEXT,
  ADD COLUMN "providerRef"     TEXT,
  ADD COLUMN "providerTxnId"   TEXT,
  ADD COLUMN "failureReason"   TEXT,
  ADD COLUMN "attempts"        INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "dispatchedAt"    TIMESTAMP(3),
  ADD COLUMN "lastCheckedAt"   TIMESTAMP(3),
  ADD COLUMN "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "payouts_providerRef_key" ON "payouts"("providerRef");
CREATE INDEX "payouts_status_idx" ON "payouts"("status");
