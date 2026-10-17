// Tola as a rail: start a charge or disbursement, and answer "what happened
// to reference X?" from the stored event stream.
//
// Tola has no status API. Outcomes arrive as events (tolaEvents.service
// stores every one in provider_events), so a status check is a lookup of the
// notification event whose customerreference is our reference. With no event
// yet, transactionRefCheck tells "accepted, still running" apart from "never
// created". That distinction only holds inside Tola's 48h window; past it, the
// item stays pending and the daily report flags it for the Tola portal.

import { prisma } from "../lib/prisma.js";
import {
  assertStubAllowed,
  isTolaConfigured,
  type Operator,
} from "../lib/paymentConfig.js";
import {
  createTolaTransaction,
  newTolaReference,
  tolaRefCheck,
  toMinorUnits,
  TolaUncertain,
  type TolaCreateResult,
  type TolaTransactionType,
} from "./tola.service.js";

export const TOLA = "tola";

/** refCheck answers are only meaningful for references younger than this. */
const REF_CHECK_WINDOW_MS = 47 * 60 * 60 * 1000;

export interface TolaCheck {
  status: "pending" | "succeeded" | "failed" | "not_found";
  providerTxnId?: string;
  reason?: string;
  amountMinor?: number;
  currency?: string;
}

export { newTolaReference };

/**
 * Send a charge or disbursement. Returns the create result; throws
 * TolaUncertain when the outcome is unknown (caller keeps the item pending
 * and lets reconciliation resolve it).
 */
export async function startTolaTransaction(input: {
  type: TolaTransactionType;
  operator: Operator;
  msisdn: string;
  amount: number;
  currency: "USD" | "LRD";
  reference: string;
}): Promise<TolaCreateResult> {
  if (!isTolaConfigured()) {
    assertStubAllowed(`Tola ${input.type}`);
    await recordStubOutcome(input);
    return { kind: "accepted", reference: `stub.${input.reference}` };
  }
  return createTolaTransaction({
    type: input.type,
    operator: input.operator,
    msisdn: input.msisdn,
    amountMinor: toMinorUnits(input.amount),
    currency: input.currency,
    sourceReference: input.reference,
  });
}

export async function checkTola(reference: string, opts: { createdAt: Date }): Promise<TolaCheck> {
  const event = await prisma.providerEvent.findFirst({
    where: { provider: TOLA, type: "notification", customerReference: reference },
    orderBy: { receivedAt: "desc" },
  });
  if (event) {
    return {
      status: event.success ? "succeeded" : "failed",
      providerTxnId: event.operatorReference ?? event.reference,
      reason: event.success ? undefined : event.errorMessage ?? `tola error ${event.errorCode ?? "?"}`,
      amountMinor: event.amountMinor ?? undefined,
      currency: event.currency ?? undefined,
    };
  }

  if (!isTolaConfigured()) {
    assertStubAllowed("Tola status");
    return { status: "pending" };
  }
  if (Date.now() - opts.createdAt.getTime() > REF_CHECK_WINDOW_MS) {
    // Too old for refCheck to be conclusive; Tola guarantees a notification,
    // so this needs a person and the Tola portal.
    return { status: "pending", reason: "no Tola event after 47h" };
  }
  const check = await tolaRefCheck(reference);
  return check.found ? { status: "pending" } : { status: "not_found" };
}

export { TolaUncertain };

/**
 * Development only: without Tola credentials, write the success event the
 * real stream would deliver, so the full flow (settle, payout, release) runs
 * locally through the same code path.
 */
async function recordStubOutcome(input: {
  type: TolaTransactionType;
  operator: Operator;
  msisdn: string;
  amount: number;
  currency: "USD" | "LRD";
  reference: string;
}) {
  const reference = `stub.${input.reference}`;
  await prisma.providerEvent.create({
    data: {
      provider: TOLA,
      reference,
      eventId: reference,
      type: "notification",
      customerReference: input.reference,
      sourceReference: reference,
      operatorReference: `STUB-${input.reference.slice(0, 10)}`,
      channel: `STUB.${input.operator.toUpperCase()}`,
      msisdn: input.msisdn,
      success: true,
      amountMinor: toMinorUnits(input.amount),
      currency: input.currency,
      occurredAt: new Date(),
      payload: { stub: true, type: input.type },
      processedAt: new Date(),
      outcome: "stub",
    },
  });
}
