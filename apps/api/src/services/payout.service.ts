import { prisma } from "../lib/prisma.js";
import {
  initiateDisbursement,
  DisbursementUnavailable,
  type DisbursementProvider,
} from "./disbursement.service.js";
import { sendBulkPush } from "./notification.service.js";
import { recordLedgerEntry } from "./ledger.service.js";
import { getUsdToLrd } from "./exchangeRate.service.js";

// Payout engine writes audit rows with a null actor — these are system events.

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
      | "already_paid_out",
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
  confirmationRef: string;
  notifiedMemberIds: string[];
}

/**
 * disburse_payout(group_id, round_number) — the one and only payout path.
 *
 *   No HTTP route reaches this function. It is imported by the webhook
 *   pipeline and (eventually) an internal scheduler. Calling conventions:
 *
 *     - Both IDs are required; the function re-checks that the round number
 *       belongs to the given group (no cross-group payouts).
 *     - All DB state transitions happen inside the transaction; after commit
 *       we run the provider dispatch + push notifications, then write a
 *       final audit entry stamped with the provider's confirmation ref.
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

  // -- 6-8. State change via the DB function disburse_payout(group_id, round_number).
  //         The function itself re-asserts all-members-paid, flips confirmed →
  //         paid_out under the lock trigger, marks the round completed, and
  //         advances the group's round pointer (activates next pending round,
  //         or completes the group). Returns (round_id, recipient_id, amount).
  let dbResult: { round_id: string; recipient_id: string; amount: string };
  try {
    const rows = await prisma.$queryRaw<
      Array<{ round_id: string; recipient_id: string; amount: string }>
    >`SELECT * FROM disburse_payout(${groupId}::uuid, ${roundNumber}::int)`;
    const row = rows[0];
    if (!row) {
      throw new PayoutAssertionError(
        "disburse_payout returned no rows",
        "round_not_found",
      );
    }
    dbResult = row;
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (msg.toLowerCase().includes("not all members paid")) {
      throw new PayoutAssertionError(msg, "not_all_members_confirmed");
    }
    if (msg.toLowerCase().includes("already completed")) {
      throw new PayoutAssertionError(msg, "already_paid_out");
    }
    throw err;
  }

  if (dbResult.recipient_id !== recipient.id) {
    // Paranoid check: the DB function and the service must agree on the recipient.
    throw new PayoutAssertionError(
      `DB disburse_payout returned recipient ${dbResult.recipient_id}, expected ${recipient.id}`,
      "recipient_position_mismatch",
    );
  }

  // Audit intent BEFORE calling the provider so the trail survives even a crash
  // mid-dispatch.
  await prisma.auditLog.create({
    data: {
      actorId: null,
      action: "payout.disbursement_initiating",
      entityType: "SusuRound",
      entityId: dbResult.round_id,
      metadata: {
        groupId,
        roundNumber,
        recipientId: recipient.id,
        amount: expectedTotal,
        provider,
      },
    },
  });

  // -- 5 (continued): actually kick off the provider transfer
  let providerResult;
  try {
    providerResult = await initiateDisbursement({
      provider,
      recipientMsisdn,
      amount: expectedTotal,
      currency: group.currency,
      externalRef: `payout:${dbResult.round_id}`,
    });
  } catch (err) {
    const reason =
      err instanceof DisbursementUnavailable
        ? `provider_unavailable:${err.provider}`
        : (err as Error).message;
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: "payout.disbursement_failed",
        entityType: "SusuRound",
        entityId: dbResult.round_id,
        metadata: {
          groupId,
          roundNumber,
          recipientId: recipient.id,
          amount: expectedTotal,
          provider,
          reason,
        },
      },
    });
    throw err;
  }

  // -- 6. Audit the successful disbursement with the provider's confirmation ref
  await prisma.auditLog.create({
    data: {
      actorId: null,
      action: "payout.disbursed",
      entityType: "SusuRound",
      entityId: dbResult.round_id,
      metadata: {
        groupId,
        roundNumber,
        recipientId: recipient.id,
        amount: expectedTotal,
        currency: group.currency,
        provider,
        confirmationRef: providerResult.confirmationRef,
      },
    },
  });

  // Transparency ledger: every member of the group sees this row.
  await recordLedgerEntry({
    groupId,
    memberId: recipient.id,
    actionType: "payout_sent",
    amount: expectedTotal,
    currency: group.currency,
    roundNumber,
    mobileRef: providerResult.confirmationRef,
    metadata: { provider, recipientPhone: recipientMsisdn },
  });

  // ---- Circle Score data writes ----
  // These run outside the disburse_payout DB function since they're application-
  // layer concerns that don't need to hold the row-lock the function acquired.
  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      // Mark recipient as having received a payout this round
      await tx.groupMember.updateMany({
        where: { groupId, userId: recipient.id, status: "active" },
        data: { payoutReceivedAt: now },
      });

      // Increment cyclesCompleted for ALL active members in this group.
      // The recipient increments the same as everyone else — they participated
      // fully in this cycle.
      await tx.groupMember.updateMany({
        where: { groupId, status: "active" },
        data: { cyclesCompleted: { increment: 1 } },
      });

      // firstCompletedCycleAt: only populate once (first cycle ever)
      await tx.groupMember.updateMany({
        where: { groupId, status: "active", firstCompletedCycleAt: null },
        data: { firstCompletedCycleAt: now },
      });
    });
  } catch (err) {
    // Non-fatal: the payout already succeeded. Log and continue so callers
    // are not blocked. The nightly backfill will repair any missing values.
    console.error("[payout] Failed to write Circle Score fields after payout:", err);
  }

  // -- 9. Notify every group member. Use the freshly-fetched active members so
  //       this is resilient to the round advancing mid-function.
  const usdToLrd = await getUsdToLrd();
  const recipientName = recipient.displayName ?? recipient.phoneNumber;
  const notifications = group.members.map((m) => ({
    userId: m.userId,
    title: `Round ${roundNumber} payout`,
    body:
      m.userId === recipient.id
        ? `You received ${formatAmount(expectedTotal, group.currency, usdToLrd)} from ${group.name}.`
        : `${recipientName} received ${formatAmount(expectedTotal, group.currency, usdToLrd)} from ${group.name}.`,
    data: {
      groupId,
      roundId: dbResult.round_id,
      roundNumber: String(roundNumber),
      recipientId: recipient.id,
    },
  }));
  const deliveries = await sendBulkPush(notifications);
  const notifiedMemberIds = deliveries.filter((d) => d.delivered).map((d) => d.userId);

  await prisma.auditLog.create({
    data: {
      actorId: null,
      action: "payout.members_notified",
      entityType: "SusuRound",
      entityId: dbResult.round_id,
      metadata: {
        groupId,
        roundNumber,
        recipientId: recipient.id,
        totalNotified: notifiedMemberIds.length,
        totalAttempted: notifications.length,
      },
    },
  });

  return {
    groupId,
    roundId: dbResult.round_id,
    roundNumber,
    recipientId: recipient.id,
    amount: expectedTotal.toFixed(2),
    provider,
    confirmationRef: providerResult.confirmationRef,
    notifiedMemberIds,
  };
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
