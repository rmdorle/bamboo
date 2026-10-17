-- CreateEnum
CREATE TYPE "PayoutScheduleStatus" AS ENUM ('scheduled', 'completed', 'forfeited');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('pending', 'released', 'failed');

-- AlterEnum
ALTER TYPE "RoundStatus" ADD VALUE 'forfeited';

-- DropForeignKey
ALTER TABLE "admin_audit_log" DROP CONSTRAINT "admin_audit_log_adminId_fkey";

-- DropForeignKey
ALTER TABLE "communication_events" DROP CONSTRAINT "communication_events_groupId_fkey";

-- DropForeignKey
ALTER TABLE "communication_events" DROP CONSTRAINT "communication_events_recordedBy_fkey";

-- DropForeignKey
ALTER TABLE "communication_events" DROP CONSTRAINT "communication_events_userId_fkey";

-- DropForeignKey
ALTER TABLE "device_tokens" DROP CONSTRAINT "device_tokens_userId_fkey";

-- DropForeignKey
ALTER TABLE "group_members" DROP CONSTRAINT "group_members_exitClassifiedBy_fkey";

-- DropForeignKey
ALTER TABLE "hardship_requests" DROP CONSTRAINT "hardship_requests_groupId_fkey";

-- DropForeignKey
ALTER TABLE "hardship_requests" DROP CONSTRAINT "hardship_requests_reviewerId_fkey";

-- DropForeignKey
ALTER TABLE "hardship_requests" DROP CONSTRAINT "hardship_requests_userId_fkey";

-- DropForeignKey
ALTER TABLE "invites" DROP CONSTRAINT "invites_groupId_fkey";

-- DropForeignKey
ALTER TABLE "invites" DROP CONSTRAINT "invites_inviteeId_fkey";

-- DropForeignKey
ALTER TABLE "invites" DROP CONSTRAINT "invites_inviterId_fkey";

-- DropForeignKey
ALTER TABLE "kyc_submissions" DROP CONSTRAINT "kyc_submissions_reviewerId_fkey";

-- DropForeignKey
ALTER TABLE "kyc_submissions" DROP CONSTRAINT "kyc_submissions_userId_fkey";

-- DropForeignKey
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_groupId_fkey";

-- DropForeignKey
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_memberId_fkey";

-- DropForeignKey
ALTER TABLE "member_agreements" DROP CONSTRAINT "member_agreements_groupId_fkey";

-- DropForeignKey
ALTER TABLE "member_agreements" DROP CONSTRAINT "member_agreements_memberId_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_groupId_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_roundId_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_userId_fkey";

-- DropForeignKey
ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_userId_fkey";

-- DropForeignKey
ALTER TABLE "score_events" DROP CONSTRAINT "score_events_userId_fkey";

-- DropForeignKey
ALTER TABLE "score_recompute_jobs" DROP CONSTRAINT "score_recompute_jobs_userId_fkey";

-- DropForeignKey
ALTER TABLE "score_snapshots" DROP CONSTRAINT "score_snapshots_userId_fkey";

-- DropForeignKey
ALTER TABLE "susu_rounds" DROP CONSTRAINT "susu_rounds_recipientId_fkey";

-- DropForeignKey
ALTER TABLE "ussd_sessions" DROP CONSTRAINT "ussd_sessions_userId_fkey";

-- DropForeignKey
ALTER TABLE "vouches" DROP CONSTRAINT "vouches_circleId_fkey";

-- DropForeignKey
ALTER TABLE "vouches" DROP CONSTRAINT "vouches_voucheeId_fkey";

-- DropForeignKey
ALTER TABLE "vouches" DROP CONSTRAINT "vouches_voucherId_fkey";

-- DropIndex
DROP INDEX "score_recompute_jobs_status_priority_idx";

-- DropIndex
DROP INDEX "susu_groups_visibility_status_idx";

-- DropIndex
DROP INDEX "users_kycStatus_idx";

-- AlterTable
ALTER TABLE "admin_audit_log" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "admin_users" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "communication_events" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "device_tokens" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "hardship_requests" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "invites" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "kyc_submissions" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "ledger_entries" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "member_agreements" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "notifications" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "otp_attempts" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "refresh_tokens" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "score_events" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "score_recompute_jobs" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "score_snapshots" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "susu_groups" ADD COLUMN "slotsPerMember" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "susu_rounds" ALTER COLUMN "recipientId" DROP NOT NULL,
ALTER COLUMN "dueDate" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ussd_sessions" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "vouches" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "payout_schedules" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "slotNumber" INTEGER NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "status" "PayoutScheduleStatus" NOT NULL DEFAULT 'scheduled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payout_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "grossAmount" DECIMAL(12,2) NOT NULL,
    "bambooWithdrawalFee" DECIMAL(12,2) NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'pending',
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payout_schedules_groupId_idx" ON "payout_schedules"("groupId");

-- CreateIndex
CREATE INDEX "payout_schedules_userId_idx" ON "payout_schedules"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "payout_schedules_groupId_roundNumber_key" ON "payout_schedules"("groupId", "roundNumber");

-- CreateIndex
CREATE UNIQUE INDEX "payout_schedules_groupId_userId_slotNumber_key" ON "payout_schedules"("groupId", "userId", "slotNumber");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_roundId_key" ON "payouts"("roundId");

-- CreateIndex
CREATE INDEX "payouts_recipientId_idx" ON "payouts"("recipientId");

-- CreateIndex (guard: may already exist from prior drift)
CREATE UNIQUE INDEX IF NOT EXISTS "score_events_userId_dedupeKey_key" ON "score_events"("userId", "dedupeKey");

-- CreateIndex
CREATE INDEX "score_recompute_jobs_status_priority_enqueuedAt_idx" ON "score_recompute_jobs"("status", "priority", "enqueuedAt");

-- AddForeignKey
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_agreements" ADD CONSTRAINT "member_agreements_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_agreements" ADD CONSTRAINT "member_agreements_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "susu_rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_submissions" ADD CONSTRAINT "kyc_submissions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_submissions" ADD CONSTRAINT "kyc_submissions_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_exitClassifiedBy_fkey" FOREIGN KEY ("exitClassifiedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communication_events" ADD CONSTRAINT "communication_events_recordedBy_fkey" FOREIGN KEY ("recordedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "susu_rounds" ADD CONSTRAINT "susu_rounds_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hardship_requests" ADD CONSTRAINT "hardship_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hardship_requests" ADD CONSTRAINT "hardship_requests_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hardship_requests" ADD CONSTRAINT "hardship_requests_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_events" ADD CONSTRAINT "score_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_snapshots" ADD CONSTRAINT "score_snapshots_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vouches" ADD CONSTRAINT "vouches_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vouches" ADD CONSTRAINT "vouches_voucheeId_fkey" FOREIGN KEY ("voucheeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vouches" ADD CONSTRAINT "vouches_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "susu_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_inviteeId_fkey" FOREIGN KEY ("inviteeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_recompute_jobs" ADD CONSTRAINT "score_recompute_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_schedules" ADD CONSTRAINT "payout_schedules_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "susu_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_schedules" ADD CONSTRAINT "payout_schedules_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "susu_rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "member_agreements_member_group_idx" RENAME TO "member_agreements_memberId_groupId_idx";

-- RenameIndex
ALTER INDEX "member_agreements_member_group_version_key" RENAME TO "member_agreements_memberId_groupId_agreementVersion_key";
