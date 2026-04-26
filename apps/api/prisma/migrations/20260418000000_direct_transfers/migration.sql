CREATE TYPE "DirectTransferStatus" AS ENUM (
  'pending', 'payment_received', 'disbursing',
  'completed', 'failed', 'cancelled'
);

CREATE TABLE "direct_transfers" (
  "id"             UUID          NOT NULL,
  "senderId"       UUID          NOT NULL,
  "recipientId"    UUID          NOT NULL,
  "amount"         DECIMAL(12,2) NOT NULL,
  "currency"       "Currency"    NOT NULL,
  "note"           TEXT,
  "status"         "DirectTransferStatus" NOT NULL DEFAULT 'pending',
  "paymentMethod"  "MobileMoneyProvider",
  "transactionRef" TEXT,
  "disbursedAt"    TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3)  NOT NULL,
  CONSTRAINT "direct_transfers_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "direct_transfers"
  ADD CONSTRAINT "direct_transfers_senderId_fkey"
  FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "direct_transfers"
  ADD CONSTRAINT "direct_transfers_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "direct_transfers_senderId_idx"    ON "direct_transfers"("senderId");
CREATE INDEX "direct_transfers_recipientId_idx" ON "direct_transfers"("recipientId");
CREATE INDEX "direct_transfers_status_idx"      ON "direct_transfers"("status");
