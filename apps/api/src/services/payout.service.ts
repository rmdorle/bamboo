import { prisma } from "../lib/prisma.js";
import {
  checkDisbursement,
  DisbursementRejected,
  DisbursementUnavailable,
  initiateDisbursement,
  isDisbursementAvailable,
  mustRotateReferenceOnResend,
  newDisbursementReference,
  prepareDisbursement,
  type DisbursementProvider,
} from "./disbursement.service.js";
import { railOf } from "../lib/paymentConfig.js";
import { sendBulkPush } from "./notification.service.js";
import { recordLedgerEntry } from "./ledger.service.js";
import { getUsdToLrd } from "./exchangeRate.service.js";
import { sendSMS, templates } from "./sms.service.js";
import type { PayoutStatus } from "@prisma/client";

// Payout engine writes audit rows with a null actor — these are system events.

/** Dispatch attempts for a reference the provider never saw, before giving up. */
const MAX_DISPATCH_ATTEMPTS = 5;

export class PayoutAssertionError extends Error {
  constructor(
    message: string,
    public code:
      | "group_not_found"
      | "round_not_found"
      | "round_mismatch"
      | "group_inactive"
      | "not_all_members_confirmed"
      | "recipient_position_mismatch"
      | "recipient_not_assigned"
      | "recipient_not_active_member"
      | "recipient_schedule_mismatch"
      | "round_not_active"
      | "recipient_missing_wallet"
      | "amount_mismatch"
      | "already_paid_out"
      | "provider_unavailable"
      | "unverified_contributions",
  ) {
    super(message);
    this.name = "PayoutAssertionError";
  }
}

export interface DisbursePayoutResult {
  groupId: string;
  roundId: string;
  roundNumber: number;
  recipientId: string;
  amount: string;
  provider: DisbursementProvider;
  /** Our provider reference (MTN X-Reference-Id); stable across retries. */
  confirmationRef: string;
  payoutId: string;
  payoutStatus: PayoutStatus;
}

/**
 * disburse_payout(group_id, round_number) — the one and only payout path.
 *
 *   No HTTP route reaches this function. It is imported by the webhook
 *   pipeline, the contribution side effects, and the reconciliation job.
 *
 *     - Both IDs are required; the function re-checks that the round number
 *       belongs to the given group (no cross-group payouts).
 *     - The round's state change and the Payout row (with the provider
 *       reference) commit together. The provider is called after commit.
 *     - The provider's acceptance is not the end: the Payout stays
 *       'processing' until the provider reports SUCCESSFUL, and only then do
 *       the ledger, score and notification writes happen (finalizePayout).
 *
 * Guard clauses fail fast with PayoutAssertionError so callers can map each
 * failure to a deterministic HTTP code or retry policy.
 */
export async function runPayoutEngine(input: {
  groupId: string;
  roundNumber: number;
}): Promise<DisbursePayoutResult> {
  const { groupId, roundNumber } = input;

  // -- 1. Pre-flight guards (read-only; the real state change is atomic below)
  const group = await prisma.susuGroup.findUnique({
    where: { id: groupId },
    include: {
      members: { where: { status: "active" } },
      rounds: { where: { roundNumber } },
    },
  });
  if (!group) {
    throw new PayoutAssertionError(`Group ${groupId} not found`, "group_not_found");
  }
  if (group.status !== "active") {
    throw new PayoutAssertionError(
      `Group ${groupId} is not active (status=${group.status})`,
      "group_inactive",
    );
  }

  const round = group.rounds[0];
  if (!round) {
    throw new PayoutAssertionError(
      `Round ${roundNumber} not found for group ${groupId}`,
      "round_not_found",
    );
  }
  if (round.roundNumber !== roundNumber) {
    throw new PayoutAssertionError(
      `Round number mismatch (asked ${roundNumber}, got ${round.roundNumber})`,
      "round_mismatch",
    );
  }
  if (round.status === "completed") {
    throw new PayoutAssertionError(
      `Round ${roundNumber} for group ${groupId} is already paid out`,
      "already_paid_out",
    );
  }
  if (round.status !== "active") {
    throw new PayoutAssertionError(
      `Round ${roundNumber} for group ${groupId} is not open (status=${round.status})`,
      "round_not_active",
    );
  }

  // -- 2. Verify every active member has a confirmed contribution for this round
  //       ('cured' = paid late; the DB function counts it as paid too)
  const memberCount = group.members.length;
  const confirmedCount = await prisma.contribution.count({
    where: {
      roundId: round.id,
      status: { in: ["confirmed", "cured", "paid_out"] },
    },
  });
  if (confirmedCount < memberCount) {
    throw new PayoutAssertionError(
      `Not all members have paid (${confirmedCount}/${memberCount})`,
      "not_all_members_confirmed",
    );
  }

  // -- 3. Identify recipient. The round's recipientId is the source of truth: it
  //       is written from the PayoutSchedule at activation, and unlike
  //       payoutPosition (1..N, one per member) it is correct for shuffled and
  //       multi-slot schedules where roundNumber can exceed the member count.
  if (!round.recipientId) {
    throw new PayoutAssertionError(
      `Round ${roundNumber} of group ${groupId} has no recipient (forfeited or unassigned)`,
      "recipient_not_assigned",
    );
  }
  const recipientMembership = group.members.find((m) => m.userId === round.recipientId);
  if (!recipientMembership) {
    throw new PayoutAssertionError(
      `Round ${roundNumber} recipient ${round.recipientId} is not an active member of group ${groupId}`,
      "recipient_not_active_member",
    );
  }
  // Cross-check against the schedule so a stray write to either side is caught.
  const scheduled = await prisma.payoutSchedule.findUnique({
    where: { groupId_roundNumber: { groupId, roundNumber } },
  });
  if (scheduled && scheduled.userId !== round.recipientId) {
    throw new PayoutAssertionError(
      `Recipient mismatch: schedule has ${scheduled.userId} for round ${roundNumber} but round has ${round.recipientId}`,
      "recipient_schedule_mismatch",
    );
  }

  const recipient = await prisma.user.findUnique({
    where: { id: recipientMembership.userId },
  });
  if (!recipient) {
    throw new PayoutAssertionError(
      `Recipient ${recipientMembership.userId} not found`,
      "recipient_position_mismatch",
    );
  }

  // -- 4. Amount = contribution_amount × total_members
  const perMember = Number(group.contributionAmount);
  const totalMembers = group.maxMembers;
  const expectedTotal = perMember * totalMembers;
  const roundExpected = Number(round.totalExpected);
  if (Math.abs(expectedTotal - roundExpected) > 0.001) {
    throw new PayoutAssertionError(
      `Amount mismatch: computed ${expectedTotal} but round recorded ${roundExpected}`,
      "amount_mismatch",
    );
  }

  // -- 5. Resolve recipient's mobile-money rails
  const provider: DisbursementProvider =
    recipient.mobileMoneyProvider === "lonestar" ? "mtn" : "orange";
  const recipientMsisdn =
    provider === "mtn"
      ? recipient.lonestarNumber ?? recipient.phoneNumber
      : recipient.orangeMoneyNumber ?? recipient.phoneNumber;
  if (!recipientMsisdn) {
    throw new PayoutAssertionError(
      `Recipient ${recipient.id} has no registered ${provider} wallet`,
      "recipient_missing_wallet",
    );
  }
  // Check the rail BEFORE the round is closed: once disburse_payout commits,
  // the round is completed and the money is owed.
  if (!isDisbursementAvailable(provider)) {
    throw new PayoutAssertionError(
      `Payouts via ${provider} are not available; round ${roundNumber} of group ${groupId} is on hold`,
      "provider_unavailable",
    );
  }

  // -- 5b. Funding: pay out only money the provider confirmed we received.
  //        Admin-recorded and cash contributions never reached Bamboo's
  //        wallet, so a pot that includes them would be paid from other
  //        circles' money.
  const unverified = await prisma.contribution.count({
    where: {
      roundId: round.id,
      status: { in: ["confirmed", "cured"] },
      providerVerifiedAt: null,
    },
  });
  if (unverified > 0) {
    throw new PayoutAssertionError(
      `${unverified} contribution(s) in round ${roundNumber} of group ${groupId} were not confirmed by a payment provider`,
      "unverified_contributions",
    );
  }

  // -- 6-8. State change via the DB function disburse_payout(group_id, round_number),
  //         in the same transaction as the Payout row that carries our
  //         provider reference. The function re-asserts all-members-paid,
  //         flips confirmed → paid_out under the lock trigger, marks the round
  //         completed, and advances the group's round pointer.
  const { rail, referenceId: providerRef } = prepareDisbursement(provider);
  let dbResult: { round_id: string; recipient_id: string; amount: string };
  let payoutId: string;
  try {
    ({ dbResult, payoutId } = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ round_id: string; recipient_id: string; amount: string }>
      >`SELECT * FROM disburse_payout(${groupId}::uuid, ${roundNumber}::int)`;
      const row = rows[0];
      if (!row) {
        throw new PayoutAssertionError("disburse_payout returned no rows", "round_not_found");
      }
      if (row.recipient_id !== recipient.id) {
        // Paranoid check: the DB function and the service must agree on the recipient.
        throw new PayoutAssertionError(
          `DB disburse_payout returned recipient ${row.recipient_id}, expected ${recipient.id}`,
          "recipient_position_mismatch",
        );
      }
      const payout = await tx.payout.create({
        data: {
          roundId: row.round_id,
          recipientId: recipient.id,
          grossAmount: expectedTotal,
          bambooWithdrawalFee: 0,
          netAmount: expectedTotal,
          currency: group.currency,
          provider,
          rail,
          recipientMsisdn,
          providerRef,
          status: "pending",
        },
      });
      // Audit intent inside the transaction so the trail can't miss a payout.
      await tx.auditLog.create({
        data: {
          actorId: null,
          action: "payout.disbursement_initiating",
          entityType: "SusuRound",
          entityId: row.round_id,
          metadata: {
            groupId,
            roundNumber,
            recipientId: recipient.id,
            amount: expectedTotal,
            provider,
            payoutId: payout.id,
            providerRef,
          },
        },
      });
      return { dbResult: row, payoutId: payout.id };
    }));
  } catch (err) {
    if (err instanceof PayoutAssertionError) throw err;
    const msg = (err as Error).message ?? "";
    if (msg.toLowerCase().includes("not all members paid")) {
      throw new PayoutAssertionError(msg, "not_all_members_confirmed");
    }
    if (msg.toLowerCase().includes("already completed")) {
      throw new PayoutAssertionError(msg, "already_paid_out");
    }
    throw err;
  }

  // -- 9. Send the money. The outcome is tracked on the Payout row; the
  //       reconciliation job carries on from wherever this leaves it.
  const payoutStatus = await dispatchPayout(payoutId);

  return {
    groupId,
    roundId: dbResult.round_id,
    roundNumber,
    recipientId: recipient.id,
    amount: expectedTotal.toFixed(2),
    provider,
    confirmationRef: providerRef,
    payoutId,
    payoutStatus,
  };
}

/**
 * Pay out a round if every active member has paid. Called after any
 * contribution is confirmed. Holds (provider down, unverified contributions)
 * are audited; "not everyone has paid yet" is the normal case and is silent.
 */
export async function maybeTriggerPayout(roundId: string, trigger: string): Promise<void> {
  const round = await prisma.susuRound.findUnique({
    where: { id: roundId },
    select: { id: true, groupId: true, roundNumber: true, status: true },
  });
  if (!round || round.status !== "active") return;

  try {
    const result = await runPayoutEngine({ groupId: round.groupId, roundNumber: round.roundNumber });
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: "payout.triggered",
        entityType: "SusuRound",
        entityId: round.id,
        metadata: {
          trigger,
          payoutId: result.payoutId,
          payoutStatus: result.payoutStatus,
          confirmationRef: result.confirmationRef,
        },
      },
    });
  } catch (err) {
    if (
      err instanceof PayoutAssertionError &&
      (err.code === "not_all_members_confirmed" || err.code === "already_paid_out")
    ) {
      return;
    }
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: "payout.held",
        entityType: "SusuRound",
        entityId: round.id,
        metadata: {
          trigger,
          code: err instanceof PayoutAssertionError ? err.code : "error",
          error: (err as Error).message,
        },
      },
    });
    console.error(`[payout] Round ${round.id} held: ${(err as Error).message}`);
  }
}

/**
 * Send (or re-send, with the same reference) a pending payout to the provider.
 * Returns the Payout's status afterwards.
 */
export async function dispatchPayout(payoutId: string): Promise<PayoutStatus> {
  const payout = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!payout || payout.status !== "pending") return payout?.status ?? "failed";
  if (!payout.providerRef || !payout.provider || !payout.recipientMsisdn || !payout.currency) {
    await failPayout(payout.id, "payout row is missing provider details");
    return "failed";
  }

  // dispatchedAt = when the CURRENT providerRef was first sent. Stamped before
  // the call: a lost response still has to start the reference's clock.
  await prisma.payout.update({
    where: { id: payout.id },
    data: {
      attempts: { increment: 1 },
      lastCheckedAt: new Date(),
      dispatchedAt: payout.dispatchedAt ?? new Date(),
    },
  });

  try {
    const result = await initiateDisbursement({
      provider: payout.provider as DisbursementProvider,
      rail: railOf(payout.rail, payout.provider as DisbursementProvider),
      recipientMsisdn: payout.recipientMsisdn,
      amount: Number(payout.netAmount),
      currency: payout.currency,
      referenceId: payout.providerRef,
    });

    if (result.status === "succeeded") {
      await finalizePayout(payout.id, null);
      return "released";
    }

    await prisma.payout.updateMany({
      where: { id: payout.id, status: "pending" },
      data: { status: "processing" },
    });
    await auditPayout(payout.id, payout.roundId, "payout.disbursement_accepted", {
      providerRef: payout.providerRef,
      provider: payout.provider,
    });
    // MTN usually answers PENDING at this point; one look settles fast cases.
    return await reconcilePayout(payout.id);
  } catch (err) {
    if (err instanceof DisbursementRejected) {
      await failPayout(payout.id, err.message);
      return "failed";
    }
    // Unavailable or unknown: the payout stays pending. The reconciler looks
    // the reference up and re-sends only if the provider never saw it.
    await auditPayout(payout.id, payout.roundId, "payout.disbursement_deferred", {
      providerRef: payout.providerRef,
      reason: (err as Error).message,
      retryable: err instanceof DisbursementUnavailable ? err.retryable : true,
    });
    console.error(`[payout] Dispatch deferred for payout ${payout.id}: ${(err as Error).message}`);
    return "pending";
  }
}

/**
 * Bring one payout in line with the provider. Used by the reconciliation job,
 * the MTN callback, and right after dispatch.
 */
export async function reconcilePayout(payoutId: string): Promise<PayoutStatus> {
  const payout = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!payout) return "failed";
  if (payout.status !== "pending" && payout.status !== "processing") return payout.status;
  if (!payout.providerRef || !payout.provider) {
    await failPayout(payout.id, "payout row is missing provider details");
    return "failed";
  }

  const provider = payout.provider as DisbursementProvider;
  const rail = railOf(payout.rail, provider);
  const check = await checkDisbursement(provider, payout.providerRef, rail, {
    createdAt: payout.dispatchedAt ?? payout.createdAt,
  });
  await prisma.payout.update({ where: { id: payout.id }, data: { lastCheckedAt: new Date() } });

  switch (check.status) {
    case "succeeded":
      await finalizePayout(payout.id, check.providerTxnId ?? null);
      return "released";
    case "failed":
      await failPayout(payout.id, check.reason ?? "provider reported FAILED");
      return "failed";
    case "pending":
      await prisma.payout.updateMany({
        where: { id: payout.id, status: "pending" },
        data: { status: "processing", dispatchedAt: payout.dispatchedAt ?? new Date() },
      });
      return "processing";
    case "not_found":
      // The provider never received it, so re-sending with the same
      // reference cannot pay twice.
      if (payout.status === "processing") {
        // Accepted earlier but now unknown: don't guess. The daily report flags it.
        return "processing";
      }
      if (payout.attempts >= MAX_DISPATCH_ATTEMPTS) {
        await failPayout(payout.id, `provider never received the transfer after ${payout.attempts} attempts`);
        return "failed";
      }
      if (mustRotateReferenceOnResend(rail)) {
        // Tola: the not-found answer burned this reference. New one, new clock.
        const nextRef = newDisbursementReference(rail);
        await prisma.payout.updateMany({
          where: { id: payout.id, status: "pending", providerRef: payout.providerRef },
          data: { providerRef: nextRef, dispatchedAt: null },
        });
        await auditPayout(payout.id, payout.roundId, "payout.reference_rotated", {
          previousRef: payout.providerRef,
          providerRef: nextRef,
          rail,
        });
      }
      return dispatchPayout(payout.id);
  }
}

/**
 * The provider confirmed the money reached the recipient. Only now do the
 * transparency ledger, Circle Score fields and member notifications run.
 * Idempotent: the status compare-and-set lets exactly one caller through.
 */
export async function finalizePayout(payoutId: string, providerTxnId: string | null): Promise<void> {
  const now = new Date();
  const { count } = await prisma.payout.updateMany({
    where: { id: payoutId, status: { in: ["pending", "processing"] } },
    data: { status: "released", releasedAt: now, providerTxnId },
  });
  if (count === 0) return;

  const payout = await prisma.payout.findUniqueOrThrow({
    where: { id: payoutId },
    include: {
      round: { include: { group: { include: { members: { where: { status: "active" } } } } } },
      recipient: true,
    },
  });
  const { round, recipient } = payout;
  const group = round.group;
  const amount = Number(payout.netAmount);
  const mobileRef = providerTxnId ?? payout.providerRef ?? payout.id;

  await auditPayout(payout.id, round.id, "payout.disbursed", {
    groupId: group.id,
    roundNumber: round.roundNumber,
    recipientId: recipient.id,
    amount,
    currency: group.currency,
    provider: payout.provider,
    confirmationRef: payout.providerRef,
    providerTxnId,
  });

  // Transparency ledger: every member of the group sees this row.
  await recordLedgerEntry({
    groupId: group.id,
    memberId: recipient.id,
    actionType: "payout_sent",
    amount,
    currency: group.currency,
    roundNumber: round.roundNumber,
    mobileRef,
    metadata: { provider: payout.provider, recipientPhone: payout.recipientMsisdn },
  });

  // ---- Circle Score data writes ----
  try {
    await prisma.$transaction(async (tx) => {
      // Mark recipient as having received a payout this round
      await tx.groupMember.updateMany({
        where: { groupId: group.id, userId: recipient.id, status: "active" },
        data: { payoutReceivedAt: now },
      });
      // Every active member completed this cycle, the recipient included.
      await tx.groupMember.updateMany({
        where: { groupId: group.id, status: "active" },
        data: { cyclesCompleted: { increment: 1 } },
      });
      // firstCompletedCycleAt: only populate once (first cycle ever)
      await tx.groupMember.updateMany({
        where: { groupId: group.id, status: "active", firstCompletedCycleAt: null },
        data: { firstCompletedCycleAt: now },
      });
    });
  } catch (err) {
    // Non-fatal: the payout already succeeded. The nightly backfill repairs gaps.
    console.error("[payout] Failed to write Circle Score fields after payout:", err);
  }

  // Notify every group member.
  try {
    const usdToLrd = await getUsdToLrd();
    const recipientName = recipient.displayName ?? recipient.phoneNumber;
    const formatted = formatAmount(amount, group.currency, usdToLrd);
    const notifications = group.members.map((m) => ({
      userId: m.userId,
      title: `Round ${round.roundNumber} payout`,
      body:
        m.userId === recipient.id
          ? `You received ${formatted} from ${group.name}.`
          : `${recipientName} received ${formatted} from ${group.name}.`,
      data: {
        groupId: group.id,
        roundId: round.id,
        roundNumber: String(round.roundNumber),
        recipientId: recipient.id,
      },
    }));
    const deliveries = await sendBulkPush(notifications);
    const notifiedMemberIds = deliveries.filter((d) => d.delivered).map((d) => d.userId);

    await sendSMS(
      recipient.phoneNumber,
      templates.roundPayout(recipient.displayName, amount, group.currency, group.name, mobileRef),
    ).catch((err) => console.error("[payout] Recipient SMS failed:", err));

    await auditPayout(payout.id, round.id, "payout.members_notified", {
      groupId: group.id,
      roundNumber: round.roundNumber,
      recipientId: recipient.id,
      totalNotified: notifiedMemberIds.length,
      totalAttempted: notifications.length,
    });
  } catch (err) {
    console.error("[payout] Notifications failed after payout:", err);
  }
}

/** The transfer definitely did not happen. The round stays completed: the money is owed. */
export async function failPayout(payoutId: string, reason: string): Promise<void> {
  const { count } = await prisma.payout.updateMany({
    where: { id: payoutId, status: { in: ["pending", "processing"] } },
    data: { status: "failed", failureReason: reason },
  });
  if (count === 0) return;
  const payout = await prisma.payout.findUniqueOrThrow({ where: { id: payoutId } });
  await auditPayout(payout.id, payout.roundId, "payout.disbursement_failed", {
    recipientId: payout.recipientId,
    amount: payout.netAmount.toString(),
    provider: payout.provider,
    providerRef: payout.providerRef,
    reason,
  });
  console.error(
    `[payout] ALERT: payout ${payout.id} (round ${payout.roundId}) FAILED: ${reason}. ` +
    `Recipient is owed ${payout.netAmount.toString()} ${payout.currency ?? ""}. Use retryFailedPayout().`,
  );
}

/**
 * Re-send a failed payout under a fresh provider reference. Safe only because
 * a payout reaches 'failed' after the provider rejected it, reported it
 * FAILED, or never received it.
 */
export async function retryFailedPayout(payoutId: string, actorId: string | null): Promise<PayoutStatus> {
  const old = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!old || old.status !== "failed") {
    throw new Error(`Payout ${payoutId} is not in failed state`);
  }
  // The retry goes over whatever rail the operator uses now.
  const { rail, referenceId: providerRef } = prepareDisbursement(old.provider as DisbursementProvider);
  const { count } = await prisma.payout.updateMany({
    where: { id: payoutId, status: "failed" },
    data: {
      status: "pending",
      rail,
      providerRef,
      attempts: 0,
      failureReason: null,
      dispatchedAt: null,
    },
  });
  if (count === 0) throw new Error(`Payout ${payoutId} changed while retrying`);
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "payout.retry",
      entityType: "Payout",
      entityId: payoutId,
      metadata: { previousRef: old.providerRef, providerRef, previousFailure: old.failureReason },
    },
  });
  return dispatchPayout(payoutId);
}

async function auditPayout(
  payoutId: string,
  roundId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  await prisma.auditLog.create({
    data: {
      actorId: null,
      action,
      entityType: "SusuRound",
      entityId: roundId,
      metadata: { payoutId, ...metadata } as object,
    },
  });
}

function formatAmount(n: number, currency: string, usdToLrd: number): string {
  if (currency !== "USD" && currency !== "LRD") {
    return `${currency} ${n.toLocaleString("en-US")}`;
  }
  const lrd = currency === "LRD" ? n : n * usdToLrd;
  const usd = currency === "USD" ? n : n / usdToLrd;
  const lrdFmt = Math.round(lrd).toLocaleString("en-US");
  const usdFmt = usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `LRD ${lrdFmt} ($${usdFmt} USD)`;
}
