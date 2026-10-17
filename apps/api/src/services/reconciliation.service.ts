// Reconciliation: make our records agree with what the providers report.
//
// Every in-flight money movement carries a provider reference we generated
// and saved before dispatch. These sweeps look each one up at the provider
// and apply the outcome through the same compare-and-set paths the app poll
// and the MTN callback use, so overlapping runs are harmless.
//
//   - contributions: pending/missed with a live provider request
//   - direct transfers: collection leg (pending) and payout leg (disbursing)
//   - payouts: pending (dispatch outcome unknown) and processing
//
// The daily report checks invariants and writes one audit row, so drift is
// visible even when nothing threw.

import { prisma } from "../lib/prisma.js";
import { reconcileContribution } from "./payment.service.js";
import { reconcilePayout } from "./payout.service.js";
import {
  disburseTo,
  reconcileTransferCollection,
  reconcileTransferDisbursement,
} from "./directTransfer.service.js";
import { isCollectionAvailable } from "./collectionProvider.service.js";

const BATCH = 50;
/** Don't re-check an item more often than this. */
const RECHECK_MS = 60 * 1000;
/** Items stuck longer than this show up in the daily report. */
const STUCK_MS = 60 * 60 * 1000;

export interface SweepResult {
  checked: number;
  errors: number;
}

async function each<T extends { id: string }>(
  label: string,
  items: T[],
  fn: (id: string) => Promise<unknown>,
): Promise<SweepResult> {
  let errors = 0;
  for (const item of items) {
    try {
      await fn(item.id);
    } catch (err) {
      errors++;
      console.error(`[reconcile] ${label} ${item.id}: ${(err as Error).message}`);
    }
  }
  return { checked: items.length, errors };
}

export async function reconcilePendingContributions(): Promise<SweepResult> {
  const methods = (["lonestar", "orange"] as const).filter(isCollectionAvailable);
  const cutoff = new Date(Date.now() - RECHECK_MS);
  const rows = await prisma.contribution.findMany({
    where: {
      status: { in: ["pending", "missed"] },
      transactionRef: { not: null },
      paymentMethod: { in: [...methods] },
      providerStatus: { in: ["INITIATING", "PENDING"] },
      OR: [{ providerCheckedAt: null }, { providerCheckedAt: { lt: cutoff } }],
    },
    select: { id: true },
    orderBy: { providerCheckedAt: { sort: "asc", nulls: "first" } },
    take: BATCH,
  });
  return each("contribution", rows, (id) =>
    reconcileContribution(id, { actorId: null, via: "reconcile" }),
  );
}

export async function reconcileTransfers(): Promise<SweepResult> {
  const cutoff = new Date(Date.now() - RECHECK_MS);
  const collecting = await prisma.directTransfer.findMany({
    where: { status: "pending", transactionRef: { not: null }, updatedAt: { lt: cutoff } },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
  });
  // payment_received with no disbursementRef = the webhook confirmed it but
  // the process died before the payout leg started.
  const disbursing = await prisma.directTransfer.findMany({
    where: { status: { in: ["disbursing", "payment_received"] }, updatedAt: { lt: cutoff } },
    select: { id: true, status: true },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
  });

  const a = await each("transfer.collection", collecting, reconcileTransferCollection);
  const b = await each("transfer.disbursement", disbursing, async (id) => {
    const t = disbursing.find((d) => d.id === id)!;
    if (t.status === "payment_received") return disburseTo(id);
    // Touch updatedAt so the batch rotates through all stuck rows.
    await prisma.directTransfer.update({ where: { id }, data: { updatedAt: new Date() } });
    return reconcileTransferDisbursement(id);
  });
  return { checked: a.checked + b.checked, errors: a.errors + b.errors };
}

export async function reconcilePayouts(): Promise<SweepResult> {
  const cutoff = new Date(Date.now() - RECHECK_MS);
  const rows = await prisma.payout.findMany({
    where: {
      status: { in: ["pending", "processing"] },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: cutoff } }],
    },
    select: { id: true },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    take: BATCH,
  });
  return each("payout", rows, reconcilePayout);
}

let running = false;

/** One pass over everything in flight. Overlapping runs in this process are skipped. */
export async function runPaymentReconciliation(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const c = await reconcilePendingContributions();
    const t = await reconcileTransfers();
    const p = await reconcilePayouts();
    const total = c.checked + t.checked + p.checked;
    if (total > 0) {
      console.log(
        `[reconcile] contributions=${c.checked} transfers=${t.checked} payouts=${p.checked} ` +
        `errors=${c.errors + t.errors + p.errors}`,
      );
    }
  } finally {
    running = false;
  }
}

/**
 * MTN callbacks are unsigned, so their bodies are never trusted. A callback
 * only tells us which reference to look up; the provider's own status API
 * gives the answer. Unknown references are ignored.
 */
export async function reconcileByProviderReference(ref: string): Promise<"contribution" | "payout" | "transfer" | null> {
  const contribution = await prisma.contribution.findFirst({
    where: { transactionRef: ref, status: { in: ["pending", "missed"] } },
    select: { id: true },
  });
  if (contribution) {
    await reconcileContribution(contribution.id, { actorId: null, via: "callback" });
    return "contribution";
  }

  const payout = await prisma.payout.findUnique({ where: { providerRef: ref }, select: { id: true } });
  if (payout) {
    await reconcilePayout(payout.id);
    return "payout";
  }

  const transfer = await prisma.directTransfer.findFirst({
    where: { OR: [{ transactionRef: ref }, { disbursementRef: ref }] },
    select: { id: true, transactionRef: true },
  });
  if (transfer) {
    if (transfer.transactionRef === ref) await reconcileTransferCollection(transfer.id);
    else await reconcileTransferDisbursement(transfer.id);
    return "transfer";
  }
  return null;
}

export interface ReconciliationReport {
  generatedAt: string;
  failedPayouts: Array<{ id: string; roundId: string; amount: string; reason: string | null }>;
  stuckPayouts: Array<{ id: string; status: string; since: string }>;
  failedTransfers: Array<{ id: string; amount: string; reason: string | null }>;
  stuckTransfers: Array<{ id: string; status: string; since: string }>;
  completedRoundsWithoutPayout: string[];
  roundTotalMismatches: Array<{ roundId: string; recorded: string; actual: string }>;
  roundsHeldForUnverifiedContributions: string[];
  /** Money moved but not the amount we asked for. */
  amountMismatches: Array<{ kind: "contribution" | "transfer"; id: string }>;
  /** Aggregator events we couldn't place: unknown references, or lodgements with no matching member/round. */
  unmatchedProviderEvents: Array<{ reference: string; type: string; outcome: string | null; amountMinor: number | null; msisdn: string | null }>;
  /** Events stored but never applied. */
  unappliedProviderEvents: number;
  issueCount: number;
}

/**
 * Daily invariant check. Read-only apart from one audit row. Anything listed
 * here needs a person: money owed, money stuck, or totals that disagree.
 */
export async function runDailyReconciliationReport(): Promise<ReconciliationReport> {
  const now = Date.now();
  const stuckBefore = new Date(now - STUCK_MS);
  const lookback = new Date(now - 7 * 24 * 60 * 60 * 1000);

  const failedPayouts = await prisma.payout.findMany({
    where: { status: "failed" },
    select: { id: true, roundId: true, netAmount: true, failureReason: true },
  });
  const stuckPayouts = await prisma.payout.findMany({
    where: { status: { in: ["pending", "processing"] }, createdAt: { lt: stuckBefore } },
    select: { id: true, status: true, createdAt: true },
  });
  // There is no "refunded" state yet, so only recent failures are listed.
  const failedTransfers = await prisma.directTransfer.findMany({
    where: { status: "failed", updatedAt: { gte: lookback } },
    select: { id: true, amount: true, failureReason: true },
  });
  const stuckTransfers = await prisma.directTransfer.findMany({
    where: { status: { in: ["payment_received", "disbursing"] }, updatedAt: { lt: stuckBefore } },
    select: { id: true, status: true, updatedAt: true },
  });

  // Every round completed since payouts were tracked must have a Payout row.
  const completedWithoutPayout = await prisma.susuRound.findMany({
    where: { status: "completed", completedAt: { gte: lookback }, payout: null },
    select: { id: true },
  });

  // The round's running total must equal the sum of its paid contributions.
  const mismatches = await prisma.$queryRaw<Array<{ round_id: string; recorded: string; actual: string }>>`
    SELECT r."id" AS round_id,
           r."totalCollected"::text AS recorded,
           COALESCE(SUM(c."amount") FILTER (WHERE c."status" IN ('confirmed', 'cured', 'paid_out')), 0)::text AS actual
      FROM "susu_rounds" r
      LEFT JOIN "contributions" c ON c."roundId" = r."id"
     WHERE r."status" = 'active'
     GROUP BY r."id", r."totalCollected"
    HAVING r."totalCollected" <> COALESCE(SUM(c."amount") FILTER (WHERE c."status" IN ('confirmed', 'cured', 'paid_out')), 0)
  `;

  const held = await prisma.auditLog.findMany({
    where: {
      action: "payout.held",
      createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) },
      metadata: { path: ["code"], equals: "unverified_contributions" },
    },
    select: { entityId: true },
    distinct: ["entityId"],
  });

  const mismatchedContributions = await prisma.contribution.findMany({
    where: { providerStatus: "AMOUNT_MISMATCH", status: { in: ["pending", "missed"] } },
    select: { id: true },
  });
  const mismatchedTransfers = await prisma.directTransfer.findMany({
    where: { providerStatus: "AMOUNT_MISMATCH", updatedAt: { gte: lookback } },
    select: { id: true },
  });

  // Lodgements that confirmed nothing still put money in Bamboo's paybill.
  const unmatchedEvents = await prisma.providerEvent.findMany({
    where: {
      receivedAt: { gte: lookback },
      success: true,
      OR: [
        { outcome: "unmatched" },
        { outcome: { startsWith: "lodgement:" }, NOT: { outcome: { in: ["lodgement:confirmed", "lodgement:already_confirmed"] } } },
      ],
    },
    select: { reference: true, type: true, outcome: true, amountMinor: true, msisdn: true },
  });
  const unappliedEvents = await prisma.providerEvent.count({
    where: { processedAt: null, receivedAt: { lt: new Date(now - 10 * 60 * 1000) } },
  });

  const report: ReconciliationReport = {
    generatedAt: new Date(now).toISOString(),
    failedPayouts: failedPayouts.map((p) => ({
      id: p.id,
      roundId: p.roundId,
      amount: p.netAmount.toString(),
      reason: p.failureReason,
    })),
    stuckPayouts: stuckPayouts.map((p) => ({ id: p.id, status: p.status, since: p.createdAt.toISOString() })),
    failedTransfers: failedTransfers.map((t) => ({
      id: t.id,
      amount: t.amount.toString(),
      reason: t.failureReason,
    })),
    stuckTransfers: stuckTransfers.map((t) => ({ id: t.id, status: t.status, since: t.updatedAt.toISOString() })),
    completedRoundsWithoutPayout: completedWithoutPayout.map((r) => r.id),
    roundTotalMismatches: mismatches.map((m) => ({ roundId: m.round_id, recorded: m.recorded, actual: m.actual })),
    roundsHeldForUnverifiedContributions: held.map((h) => h.entityId),
    amountMismatches: [
      ...mismatchedContributions.map((c) => ({ kind: "contribution" as const, id: c.id })),
      ...mismatchedTransfers.map((t) => ({ kind: "transfer" as const, id: t.id })),
    ],
    unmatchedProviderEvents: unmatchedEvents,
    unappliedProviderEvents: unappliedEvents,
    issueCount: 0,
  };
  report.issueCount =
    report.failedPayouts.length +
    report.stuckPayouts.length +
    report.failedTransfers.length +
    report.stuckTransfers.length +
    report.completedRoundsWithoutPayout.length +
    report.roundTotalMismatches.length +
    report.roundsHeldForUnverifiedContributions.length +
    report.amountMismatches.length +
    report.unmatchedProviderEvents.length +
    (report.unappliedProviderEvents > 0 ? 1 : 0);

  await prisma.auditLog.create({
    data: {
      actorId: null,
      action: "reconciliation.report",
      entityType: "System",
      entityId: "payments",
      metadata: report as unknown as object,
    },
  });

  if (report.issueCount > 0) {
    console.error(`[reconcile] Daily report: ${report.issueCount} issue(s) need attention`, report);
  } else {
    console.log("[reconcile] Daily report: clean");
  }
  return report;
}
