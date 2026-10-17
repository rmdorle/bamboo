// Tola event stream: store every event, then apply it.
//
//   type "notification" — the outcome of a charge/disbursement WE created.
//       customerreference is our reference, so it is applied through the
//       same reconcile path as the poll, the MTN callback and the job
//       (reconcileByProviderReference → checkTola reads the stored event).
//   type "lodgement" — a member paid Bamboo's paybill from the operator's
//       USSD menu. Nothing of ours to match by reference, so it goes through
//       the phone + amount pipeline the signed webhooks use.
//   checkout events — not used yet; stored and ignored.
//
// Storing before applying makes the stream safe to replay: (provider,
// reference) is unique, and an event that was stored but not applied
// (processedAt null) is re-applied by the next replay or by the sweep.

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import type { TolaEventEnvelope } from "./tola.service.js";
import { TOLA } from "./tolaRail.service.js";
import { reconcileByProviderReference } from "./reconciliation.service.js";
import { processWebhookPayment, type WebhookProvider } from "./webhook.service.js";

interface ParsedEvent {
  reference: string;
  eventId: string | null;
  type: string;
  customerReference: string | null;
  sourceReference: string | null;
  operatorReference: string | null;
  channel: string | null;
  msisdn: string | null;
  success: boolean;
  amountMinor: number | null;
  currency: string | null;
  errorCode: number | null;
  errorMessage: string | null;
  occurredAt: Date | null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : null;
}

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isInteger(n) ? n : null;
}

export function parseTolaEvent(env: TolaEventEnvelope): ParsedEvent | null {
  const p = env.payload ?? {};
  const eventId = str(env.metadata?.event_id);

  if (env.metadata?.payload_format === "checkout") {
    const ref = str(p.checkout_reference) ?? eventId;
    if (!ref) return null;
    return {
      reference: `checkout:${ref}`,
      eventId,
      type: "checkout",
      customerReference: str((p.initiator as Record<string, unknown> | undefined)?.reference),
      sourceReference: null,
      operatorReference: null,
      channel: null,
      msisdn: null,
      success: p.status === "funds-transferred",
      amountMinor: int(p.amount_centile),
      currency: str(p.iso_currency),
      errorCode: null,
      errorMessage: str(p.status),
      occurredAt: str(p.date_finalised) ? new Date(String(p.date_finalised)) : null,
    };
  }

  const reference = str(p.reference);
  if (!reference) return null;
  // Amounts arrive as strings in centile. Anything else is unexpected; keep
  // the raw payload and let amount checks fail closed (amountMinor null).
  const amountType = str(p.amounttype);
  return {
    reference,
    eventId,
    type: str(p.type) ?? "notification",
    customerReference: str(p.customerreference),
    sourceReference: str(p.sourcereference),
    operatorReference: str(p.operatorreference),
    channel: str(p.channel),
    msisdn: str(p.msisdn),
    success: p.success === true || p.success === "true",
    amountMinor: amountType && amountType !== "centile" ? null : int(p.amount),
    currency: str(p.currency),
    errorCode: int(p.errorcode),
    errorMessage: str(p.errormessage),
    occurredAt: str(p.date) ? new Date(String(p.date)) : null,
  };
}

/**
 * Store one event and apply it. Returns the outcome label. Safe to call
 * repeatedly with the same event.
 */
export async function ingestTolaEvent(env: TolaEventEnvelope): Promise<string> {
  const ev = parseTolaEvent(env);
  if (!ev) {
    console.error("[tola.events] Unparseable event, skipped:", JSON.stringify(env).slice(0, 500));
    return "unparseable";
  }

  // Replays are routine (re-read pages, at-least-once delivery): look first so
  // they don't log a constraint violation; the unique key still settles races.
  const seen = await prisma.providerEvent.findUnique({
    where: { provider_reference: { provider: TOLA, reference: ev.reference } },
  });
  if (seen?.processedAt) return seen.outcome ?? "duplicate";
  if (seen) return applyEvent(seen.id);

  let row;
  try {
    row = await prisma.providerEvent.create({
      data: { provider: TOLA, ...ev, payload: env as unknown as Prisma.InputJsonValue },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      row = await prisma.providerEvent.findUniqueOrThrow({
        where: { provider_reference: { provider: TOLA, reference: ev.reference } },
      });
      if (row.processedAt) return row.outcome ?? "duplicate";
    } else {
      throw err;
    }
  }

  const outcome = await applyEvent(row.id);
  return outcome;
}

/** Apply a stored event (idempotent: the targets use compare-and-set). */
export async function applyEvent(eventRowId: string): Promise<string> {
  const ev = await prisma.providerEvent.findUniqueOrThrow({ where: { id: eventRowId } });
  let outcome: string;

  if (ev.type === "checkout") {
    outcome = "ignored:checkout";
  } else if (ev.type === "lodgement") {
    outcome = await applyLodgement(ev);
  } else if (ev.customerReference) {
    const matched = await reconcileByProviderReference(ev.customerReference);
    outcome = matched ?? ((await referenceKnown(ev.customerReference)) ? "already_settled" : "unmatched");
    if (outcome === "unmatched") {
      console.error(
        `[tola.events] Notification ${ev.reference} for unknown reference ${ev.customerReference} ` +
        `(success=${ev.success}). Check the Tola portal.`,
      );
    }
  } else {
    outcome = "unmatched";
  }

  await prisma.providerEvent.update({
    where: { id: ev.id },
    data: { processedAt: new Date(), outcome },
  });
  return outcome;
}

/** Is this one of our references, already settled by another path? */
async function referenceKnown(ref: string): Promise<boolean> {
  const [c, p, t] = await Promise.all([
    prisma.contribution.count({ where: { transactionRef: ref } }),
    prisma.payout.count({ where: { providerRef: ref } }),
    prisma.directTransfer.count({ where: { OR: [{ transactionRef: ref }, { disbursementRef: ref }] } }),
  ]);
  return c + p + t > 0;
}

function operatorFromChannel(channel: string | null): WebhookProvider | null {
  const op = channel?.split(".")[1]?.toUpperCase();
  if (!op) return null;
  if (op.includes("ORANGE")) return "orange";
  if (op.includes("MTN") || op.includes("LONESTAR")) return "mtn";
  return null;
}

async function applyLodgement(ev: {
  reference: string;
  channel: string | null;
  msisdn: string | null;
  amountMinor: number | null;
  currency: string | null;
  occurredAt: Date | null;
  success: boolean;
}): Promise<string> {
  if (!ev.success) return "lodgement:not_successful";
  const provider = operatorFromChannel(ev.channel);
  if (!provider) return "lodgement:unknown_channel";
  if (!ev.msisdn || ev.amountMinor === null) return "lodgement:incomplete";
  if (ev.currency !== "USD" && ev.currency !== "LRD") return "lodgement:unsupported_currency";

  const digits = ev.msisdn.replace(/\D/g, "");
  const result = await processWebhookPayment({
    provider,
    senderPhone: `+${digits.startsWith("231") ? digits : `231${digits.replace(/^0/, "")}`}`,
    amount: ev.amountMinor / 100,
    currency: ev.currency,
    // Tola's reference is unique per lodgement: the pipeline's duplicate check uses it.
    transactionRef: `tola:${ev.reference}`,
    receivedAt: ev.occurredAt ?? new Date(),
  });
  return `lodgement:${result.status}`;
}

/** Re-apply events that were stored but never applied (crash mid-apply). */
export async function applyPendingTolaEvents(limit = 100): Promise<number> {
  const rows = await prisma.providerEvent.findMany({
    where: { provider: TOLA, processedAt: null, receivedAt: { lt: new Date(Date.now() - 60_000) } },
    select: { id: true },
    orderBy: { receivedAt: "asc" },
    take: limit,
  });
  for (const r of rows) {
    try {
      await applyEvent(r.id);
    } catch (err) {
      console.error(`[tola.events] Re-apply ${r.id} failed: ${(err as Error).message}`);
    }
  }
  return rows.length;
}
