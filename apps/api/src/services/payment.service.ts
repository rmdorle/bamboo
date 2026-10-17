import { prisma } from "../lib/prisma.js";
import type { Contribution, GroupFrequency, Prisma } from "@prisma/client";
import {
  checkCollection,
  CollectionRejected,
  CollectionUncertain,
  CollectionUnavailable,
  operatorOf,
  prepareCollection,
  startCollection,
  type CollectionMethod,
} from "./collectionProvider.service.js";
import { railOf } from "../lib/paymentConfig.js";
import { fireConfirmedSideEffects } from "./contribution.service.js";
import { recordLedgerEntry } from "./ledger.service.js";
import { enqueueScoreRecompute } from "../jobs/scoreRecompute.enqueue.js";

export type PaymentProvider = CollectionMethod;

export interface ProviderUnavailableError extends Error {
  statusCode: 503;
  provider: PaymentProvider;
}

export class ProviderUnavailable extends Error implements ProviderUnavailableError {
  statusCode = 503 as const;
  constructor(public provider: PaymentProvider, message: string) {
    super(message);
    this.name = "ProviderUnavailable";
  }
}

/** A request the caller can fix (wrong amount, already paid, request in flight). */
export class PaymentRequestError extends Error {
  constructor(message: string, public statusCode: 400 | 404 | 409) {
    super(message);
    this.name = "PaymentRequestError";
  }
}

/** A provider reference that never appears at the provider after this long is treated as failed. */
const NOT_FOUND_GRACE_MS = 10 * 60 * 1000;

async function writeAudit(
  tx: Prisma.TransactionClient,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  await tx.auditLog.create({
    data: { actorId, action, entityType, entityId, metadata },
  });
}

interface InitiateContext {
  contributorId: string;
  roundId: string;
  amount: number;
}

async function loadContextOrThrow(ctx: InitiateContext) {
  const round = await prisma.susuRound.findUnique({
    where: { id: ctx.roundId },
    include: {
      group: { select: { id: true, currency: true, contributionAmount: true, status: true } },
    },
  });
  if (!round) throw new Error("Round not found");
  if (round.status === "completed") throw new Error("Round is already completed");
  if (round.status !== "active") throw new Error("Round is not active");
  if (round.group.status !== "active") throw new Error("Group is not active");

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId: round.group.id, userId: ctx.contributorId },
    },
  });
  if (!membership || membership.status !== "active") {
    throw new Error("Contributor is not an active member of this group");
  }

  const contributor = await prisma.user.findUnique({
    where: { id: ctx.contributorId },
  });
  if (!contributor) throw new Error("Contributor not found");

  // Real money moves now: the amount must be exactly the circle contribution,
  // or the payout pot will not add up.
  const expected = Number(round.group.contributionAmount);
  if (Math.abs(ctx.amount - expected) > 0.001) {
    throw new PaymentRequestError(
      `Amount must equal the circle contribution of ${round.group.currency} ${round.group.contributionAmount.toString()}`,
      400,
    );
  }

  return { round, contributor, group: round.group };
}

function payerNumber(
  method: CollectionMethod,
  user: { phoneNumber: string; orangeMoneyNumber: string | null; lonestarNumber: string | null },
): string {
  return method === "orange"
    ? user.orangeMoneyNumber ?? user.phoneNumber
    : user.lonestarNumber ?? user.phoneNumber;
}

/**
 * Charge a member for their contribution to the current round.
 *
 *   1. Reuse the member's open (pending/missed) contribution row, or create one,
 *      and write our provider reference to it BEFORE calling the provider, so a
 *      crash mid-call still leaves something the reconciler can look up.
 *   2. Ask the provider to collect. The outcome arrives later: via the app's
 *      status poll, the MTN callback, or the reconciliation job, all of which
 *      go through reconcileContribution().
 */
async function initiateCollection(method: CollectionMethod, ctx: InitiateContext) {
  const { contributor, group } = await loadContextOrThrow(ctx);

  let prepared: ReturnType<typeof prepareCollection>;
  try {
    prepared = prepareCollection(method);
  } catch (err) {
    throw new ProviderUnavailable(method, (err as Error).message);
  }

  // A request may already be waiting on the member's phone. Charging again
  // would let them approve both. Ask the provider where it stands first.
  const open = await prisma.contribution.findFirst({
    where: { roundId: ctx.roundId, contributorId: ctx.contributorId },
    orderBy: { createdAt: "desc" },
  });
  if (open && ["confirmed", "cured", "paid_out"].includes(open.status)) {
    throw new PaymentRequestError("You have already paid for this round", 409);
  }
  if (
    open?.transactionRef &&
    (open.providerStatus === "INITIATING" || open.providerStatus === "PENDING")
  ) {
    const settled = await reconcileContribution(open.id, { actorId: ctx.contributorId, via: "initiate" });
    if (settled.status === "confirmed" || settled.status === "cured") {
      return { contribution: settled.contribution, transactionRef: open.transactionRef, status: settled.status };
    }
    if (settled.status === "pending") {
      throw new PaymentRequestError(
        "A payment request is already waiting for your approval. Approve or decline it on your phone first.",
        409,
      );
    }
  }

  const { rail, referenceId } = prepared;
  const contribution = await prisma.$transaction(async (tx) => {
    // Serialise initiations for this round so two taps can't create two rows.
    await tx.$executeRaw`SELECT 1 FROM "susu_rounds" WHERE "id" = ${ctx.roundId}::uuid FOR UPDATE`;
    const existing = await tx.contribution.findFirst({
      where: {
        roundId: ctx.roundId,
        contributorId: ctx.contributorId,
        status: { in: ["pending", "missed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    // The in-flight check above ran before this lock. A concurrent tap may have
    // sent a request since; overwriting its reference would let the member
    // approve two charges and leave the first one untracked.
    if (
      existing?.transactionRef &&
      (existing.providerStatus === "INITIATING" || existing.providerStatus === "PENDING")
    ) {
      throw new PaymentRequestError(
        "A payment request is already waiting for your approval. Approve or decline it on your phone first.",
        409,
      );
    }
    const data = {
      amount: ctx.amount,
      currency: group.currency,
      paymentMethod: method,
      transactionRef: referenceId,
      providerRail: rail,
      providerRequestedAt: new Date(),
      providerStatus: "INITIATING",
      providerTxnId: null,
      providerCheckedAt: null,
    } as const;
    const row = existing
      ? await tx.contribution.update({ where: { id: existing.id }, data })
      : await tx.contribution.create({
          data: { ...data, roundId: ctx.roundId, contributorId: ctx.contributorId, status: "pending" },
        });
    await writeAudit(tx, ctx.contributorId, "payment.provider_initiating", "Contribution", row.id, {
      provider: method,
      rail,
      transactionRef: referenceId,
      amount: ctx.amount,
    });
    return row;
  });

  let started;
  try {
    started = await startCollection({
      method,
      rail,
      referenceId,
      msisdn: payerNumber(method, contributor),
      amount: ctx.amount,
      currency: group.currency,
      payerMessage: "Bamboo circle contribution",
    });
  } catch (err) {
    if (err instanceof CollectionUncertain) {
      // May have reached the provider. Stay INITIATING; reconciliation will
      // find out by reference. Telling the member "failed" here could make
      // them pay twice.
      await prisma.auditLog.create({
        data: {
          actorId: ctx.contributorId,
          action: "payment.provider_uncertain",
          entityType: "Contribution",
          entityId: contribution.id,
          metadata: { provider: method, rail, transactionRef: referenceId, error: err.message },
        },
      });
      return {
        contribution,
        transactionRef: referenceId,
        status: "pending" as const,
        providerMessage: "We're confirming your payment request. Check your phone.",
      };
    }
    await markCollectionFailed(contribution.id, referenceId, ctx.contributorId, method, (err as Error).message, "initiate");
    if (err instanceof CollectionUnavailable) {
      throw new ProviderUnavailable(method, err.message);
    }
    if (err instanceof CollectionRejected) {
      throw new PaymentRequestError(err.message, err.statusCode);
    }
    return { contribution: null, transactionRef: referenceId, status: "failed" as const };
  }

  const updated = await prisma.contribution.update({
    where: { id: contribution.id },
    data: { transactionRef: started.transactionRef, providerStatus: "PENDING" },
  });
  await prisma.auditLog.create({
    data: {
      actorId: ctx.contributorId,
      action: "payment.provider_initiated",
      entityType: "Contribution",
      entityId: contribution.id,
      metadata: {
        provider: method,
        rail,
        transactionRef: started.transactionRef,
        providerMessage: started.providerMessage ?? null,
      },
    },
  });
  return {
    contribution: updated,
    transactionRef: started.transactionRef,
    status: updated.status,
    providerMessage: started.providerMessage,
    // Some operators approve on a web page instead of a PIN prompt.
    paymentUrl: started.paymentUrl,
  };
}

export function initiateOrangeMoney(ctx: InitiateContext) {
  return initiateCollection("orange", ctx);
}

export function initiateLonestar(ctx: InitiateContext) {
  return initiateCollection("lonestar", ctx);
}

/**
 * App-side status poll. Only the contributor can poll their own payment, and
 * the answer always comes from the provider, never from the request.
 */
export async function pollPaymentStatus(
  transactionRef: string,
  provider: PaymentProvider,
  actorId: string,
) {
  const existing = await prisma.contribution.findFirst({
    where: { transactionRef, paymentMethod: provider, contributorId: actorId },
  });
  if (!existing) throw new PaymentRequestError("Payment not found", 404);

  const result = await reconcileContribution(existing.id, { actorId, via: "poll" });
  return {
    transactionRef,
    provider,
    status: result.status,
    providerMessage: result.reason,
    contribution: result.contribution,
  };
}

export type ContributionReconcileStatus =
  | "pending"
  | "confirmed"
  | "cured"
  | "failed"
  | Contribution["status"];

/**
 * Bring one contribution in line with what the provider reports. Safe to call
 * concurrently from the poll, the callback and the job: every state change is
 * a compare-and-set on (status, transactionRef).
 */
export async function reconcileContribution(
  contributionId: string,
  opts: { actorId: string | null; via: string },
): Promise<{ status: ContributionReconcileStatus; contribution: Contribution | null; reason?: string }> {
  const c = await prisma.contribution.findUnique({ where: { id: contributionId } });
  if (!c) return { status: "failed", contribution: null, reason: "not_found" };
  if (!["pending", "missed"].includes(c.status) || !c.transactionRef) {
    return { status: c.status, contribution: c };
  }
  if (c.providerStatus === "FAILED" || c.providerStatus === "AMOUNT_MISMATCH") {
    return { status: "failed", contribution: c, reason: "provider_failed" };
  }
  if (c.paymentMethod !== "orange" && c.paymentMethod !== "lonestar") {
    return { status: c.status, contribution: c };
  }

  const requestedAt = c.providerRequestedAt ?? c.createdAt;
  const check = await checkCollection(
    c.paymentMethod,
    c.transactionRef,
    railOf(c.providerRail, operatorOf(c.paymentMethod)),
    { createdAt: requestedAt },
  );

  if (check.status === "succeeded" && !amountMatches(check, Number(c.amount), c.currency)) {
    // Money moved, but not the amount we asked for. Don't count it toward the
    // pot; a person has to resolve it (refund or top-up).
    const { count } = await prisma.contribution.updateMany({
      where: { id: c.id, transactionRef: c.transactionRef, status: { in: ["pending", "missed"] } },
      data: { providerStatus: "AMOUNT_MISMATCH", providerCheckedAt: new Date(), providerTxnId: check.providerTxnId ?? null },
    });
    if (count > 0) {
      await prisma.auditLog.create({
        data: {
          actorId: opts.actorId,
          action: "payment.amount_mismatch",
          entityType: "Contribution",
          entityId: c.id,
          metadata: {
            transactionRef: c.transactionRef,
            expectedMinor: Math.round(Number(c.amount) * 100),
            expectedCurrency: c.currency,
            receivedMinor: check.amountMinor ?? null,
            receivedCurrency: check.currency ?? null,
          },
        },
      });
      console.error(`[payments] ALERT: amount mismatch on contribution ${c.id} (ref ${c.transactionRef})`);
    }
    return { status: "failed", contribution: c, reason: "amount_mismatch" };
  }

  if (check.status === "succeeded") {
    const settled = await settleContribution(c.id, c.transactionRef, {
      providerTxnId: check.providerTxnId ?? null,
      actorId: opts.actorId,
      via: opts.via,
    });
    const fresh = settled ?? (await prisma.contribution.findUnique({ where: { id: c.id } }));
    return { status: fresh?.status ?? "confirmed", contribution: fresh };
  }

  const ageMs = Date.now() - requestedAt.getTime();
  if (check.status === "failed" || (check.status === "not_found" && ageMs > NOT_FOUND_GRACE_MS)) {
    await markCollectionFailed(
      c.id,
      c.transactionRef,
      opts.actorId,
      c.paymentMethod,
      check.reason ?? check.status,
      opts.via,
    );
    return { status: "failed", contribution: c, reason: check.reason ?? check.status };
  }

  await prisma.contribution.updateMany({
    where: { id: c.id, transactionRef: c.transactionRef, status: { in: ["pending", "missed"] } },
    data: { providerStatus: "PENDING", providerCheckedAt: new Date() },
  });
  return { status: "pending", contribution: c, reason: check.reason };
}

async function markCollectionFailed(
  contributionId: string,
  transactionRef: string,
  actorId: string | null,
  provider: CollectionMethod,
  reason: string,
  via: string,
) {
  // The enum has no 'failed' state: the row stays pending/missed so the member
  // can retry, and the provider outcome is kept on providerStatus + audit log.
  const { count } = await prisma.contribution.updateMany({
    where: { id: contributionId, transactionRef, status: { in: ["pending", "missed"] } },
    data: { providerStatus: "FAILED", providerCheckedAt: new Date() },
  });
  if (count === 0) return;
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "payment.provider_failed",
      entityType: "Contribution",
      entityId: contributionId,
      metadata: { provider, transactionRef, providerMessage: reason, via },
    },
  });
}

function frequencyDays(f: GroupFrequency): number {
  return f === "weekly" ? 7 : f === "biweekly" ? 14 : 30;
}

/**
 * The provider confirmed the money arrived. Flip the row to confirmed (or
 * cured, if it had been marked missed), roll up the round total, write the
 * ledger row, then run the side effects (SMS, score, payout trigger).
 * Returns null when another path already settled it.
 */
export async function settleContribution(
  contributionId: string,
  transactionRef: string,
  opts: { providerTxnId: string | null; actorId: string | null; via: string },
): Promise<Contribution | null> {
  const settled = await prisma.$transaction(async (tx) => {
    const c = await tx.contribution.findUnique({
      where: { id: contributionId },
      include: { round: { include: { group: true } } },
    });
    if (!c || c.transactionRef !== transactionRef) return null;

    const now = new Date();
    const dueDate = c.round.dueDate;
    const msLate = dueDate ? Math.max(0, now.getTime() - dueDate.getTime()) : 0;
    const latenessRatio = dueDate
      ? msLate / (frequencyDays(c.round.group.frequency) * 24 * 60 * 60 * 1000)
      : null;
    const wasMissed = c.status === "missed";

    const { count } = await tx.contribution.updateMany({
      where: { id: c.id, transactionRef, status: { in: ["pending", "missed"] } },
      data: {
        status: wasMissed ? "cured" : "confirmed",
        paidAt: now,
        latenessRatio,
        cureTimeHours: wasMissed ? Math.round(msLate / (60 * 60 * 1000)) : null,
        providerStatus: "SUCCESSFUL",
        providerTxnId: opts.providerTxnId,
        providerVerifiedAt: now,
        providerCheckedAt: now,
      },
    });
    if (count === 0) return null;

    const sum = await tx.contribution.aggregate({
      where: { roundId: c.roundId, status: { in: ["confirmed", "cured"] } },
      _sum: { amount: true },
    });
    await tx.susuRound.update({
      where: { id: c.roundId },
      data: { totalCollected: sum._sum.amount ?? 0 },
    });

    await writeAudit(tx, opts.actorId, "payment.provider_confirmed", "Contribution", c.id, {
      provider: c.paymentMethod,
      transactionRef,
      providerTxnId: opts.providerTxnId,
      via: opts.via,
    });

    await recordLedgerEntry(
      {
        groupId: c.round.groupId,
        memberId: c.contributorId,
        actionType: "contribution_received",
        amount: Number(c.amount),
        currency: c.currency,
        roundNumber: c.round.roundNumber,
        mobileRef: opts.providerTxnId ?? transactionRef,
        metadata: { provider: c.paymentMethod, via: opts.via },
      },
      tx,
    );

    return tx.contribution.findUnique({ where: { id: c.id } });
  });

  if (settled) {
    enqueueScoreRecompute(settled.contributorId, {
      priority: 5,
      reason: "contribution_confirmed",
    }).catch(() => {});
    void fireConfirmedSideEffects(settled.id);
  }
  return settled;
}

/** True unless the provider reported a different amount or currency than we charged. */
export function amountMatches(
  check: { amountMinor?: number; currency?: string },
  amount: number,
  currency: string,
): boolean {
  if (check.amountMinor !== undefined && check.amountMinor !== Math.round(amount * 100)) return false;
  if (check.currency !== undefined && check.currency !== currency) return false;
  return true;
}
