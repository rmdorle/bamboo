// One interface over the collection rails, so payment.service, the direct
// transfer flow and the reconciliation job never call a provider directly.
//
// Payment methods are operators: "lonestar" = MTN (Lonestar Cell MTN), "orange".
// Each operator is routed to a rail by paymentConfig.railFor():
//   mtn  → MTN MoMo requestToPay, status by GET
//   tola → Tola Wallet charge, outcome from the Tola event stream
//   mock → local Orange mock / MTN stubs, development only

import crypto from "crypto";
import {
  getRequestToPayStatus,
  MtnApiError,
  requestToPay,
} from "./mtn.service.js";
import { orangeMoneyInitiate, orangeMoneyStatus } from "./mocks/orangeMoney.mock.js";
import {
  assertStubAllowed,
  mtnCallbackUrl,
  PaymentStubForbidden,
  railFor,
  type Operator,
  type Rail,
} from "../lib/paymentConfig.js";
import { checkTola, newTolaReference, startTolaTransaction, TolaUncertain } from "./tolaRail.service.js";

export type CollectionMethod = "orange" | "lonestar";

/** Normalised provider status. "not_found" = provider has no such reference. */
export type CollectionStatus = "pending" | "succeeded" | "failed" | "not_found";

export interface CollectionCheck {
  status: CollectionStatus;
  providerTxnId?: string;
  reason?: string;
  /** Set when the provider reports what it actually moved (Tola). */
  amountMinor?: number;
  currency?: string;
}

export class CollectionUnavailable extends Error {
  statusCode = 503 as const;
  constructor(public method: CollectionMethod, message: string) {
    super(message);
    this.name = "CollectionUnavailable";
  }
}

/**
 * The request may or may not have reached the provider (timeout, network
 * error). Keep the item pending: reconciliation resolves it by reference.
 */
export class CollectionUncertain extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionUncertain";
  }
}

/** The provider refused this specific request (bad number, charge already running, …). */
export class CollectionRejected extends Error {
  constructor(message: string, public statusCode: 400 | 409, public providerCode?: number) {
    super(message);
    this.name = "CollectionRejected";
  }
}

export function operatorOf(method: CollectionMethod): Operator {
  return method === "lonestar" ? "mtn" : "orange";
}

export function isCollectionAvailable(method: CollectionMethod): boolean {
  return railFor(operatorOf(method)) !== null;
}

/**
 * Pick the rail and mint a reference in the format that rail needs (MTN wants
 * a dashed UUID v4; Tola allows at most 32 chars). Persist both before
 * calling startCollection.
 */
export function prepareCollection(method: CollectionMethod): { rail: Rail; referenceId: string } {
  const rail = railFor(operatorOf(method));
  if (!rail) {
    throw new CollectionUnavailable(method, `${providerLabel(method)} payments are not available yet`);
  }
  return { rail, referenceId: rail === "tola" ? newTolaReference() : crypto.randomUUID() };
}

/**
 * Ask the provider to pull money from the payer. Returns the reference to
 * track, and for some operators a web page the payer must open to approve.
 *   CollectionUnavailable — the rail can't be used right now (nothing sent)
 *   CollectionRejected    — the provider refused this request (nothing sent)
 *   CollectionUncertain   — may or may not have been sent; keep it pending
 */
export async function startCollection(input: {
  method: CollectionMethod;
  rail: Rail;
  referenceId: string;
  msisdn: string;
  amount: number;
  currency: "USD" | "LRD";
  payerMessage?: string;
}): Promise<{ transactionRef: string; providerMessage?: string; paymentUrl?: string }> {
  const msisdn = toMsisdn(input.msisdn);

  if (input.rail === "tola") {
    let res;
    try {
      res = await startTolaTransaction({
        type: "charge",
        operator: operatorOf(input.method),
        msisdn,
        amount: input.amount,
        currency: input.currency,
        reference: input.referenceId,
      });
    } catch (err) {
      throw classifyError(input.method, err);
    }
    switch (res.kind) {
      case "accepted":
        return {
          transactionRef: input.referenceId,
          providerMessage: res.paymentUrl
            ? "Open the payment page to approve"
            : "Approval request sent to the payer's phone",
          paymentUrl: res.paymentUrl,
        };
      case "unavailable":
        throw new CollectionUnavailable(input.method, res.message);
      case "rejected":
        throw new CollectionRejected(
          res.code === 31
            ? "A payment request is already waiting on this phone. Approve or decline it first."
            : res.message,
          res.code === 31 ? 409 : 400,
          res.code,
        );
    }
  }

  if (input.method === "lonestar") {
    try {
      const ref = await requestToPay({
        referenceId:  input.referenceId,
        msisdn,
        amount:       input.amount,
        currency:     input.currency,
        // externalId = our reference, so an MTN callback can be matched to it
        externalId:   input.referenceId,
        payerMessage: input.payerMessage,
        callbackUrl:  mtnCallbackUrl(),
      });
      return { transactionRef: ref, providerMessage: "Approval request sent to the payer's phone" };
    } catch (err) {
      throw classifyError("lonestar", err);
    }
  }

  // Orange on the mock rail (development only).
  try {
    assertStubAllowed("Orange Money collection");
    const res = await orangeMoneyInitiate({
      phoneNumber: input.msisdn,
      amount:      input.amount,
      currency:    input.currency,
      externalRef: input.referenceId,
    });
    if (res.status === "failed") {
      throw new CollectionRejected(res.providerMessage ?? "Orange Money rejected the payment", 400);
    }
    return { transactionRef: res.transactionRef, providerMessage: res.providerMessage };
  } catch (err) {
    throw classifyError("orange", err);
  }
}

/** Authoritative status lookup. Never trusts a callback body. */
export async function checkCollection(
  method: CollectionMethod,
  transactionRef: string,
  rail: Rail,
  opts: { createdAt: Date },
): Promise<CollectionCheck> {
  if (rail === "tola") return checkTola(transactionRef, opts);

  if (method === "lonestar") {
    try {
      const s = await getRequestToPayStatus(transactionRef);
      return {
        status:        mapMtnStatus(s.status),
        providerTxnId: s.financialTransactionId,
        reason:        s.reason,
      };
    } catch (err) {
      if (err instanceof MtnApiError && err.statusCode === 404) return { status: "not_found" };
      throw err;
    }
  }

  assertStubAllowed("Orange Money status");
  const s = await orangeMoneyStatus(transactionRef);
  return {
    status: s.status === "confirmed" ? "succeeded" : s.status,
    reason: s.providerMessage,
  };
}

export function mapMtnStatus(status: string): CollectionStatus {
  switch (status.toUpperCase()) {
    case "SUCCESSFUL": return "succeeded";
    case "FAILED":
    case "REJECTED":
    case "TIMEOUT":
    case "EXPIRED":    return "failed";
    default:           return "pending";
  }
}

/** Providers want the MSISDN as digits with country code, no plus sign. */
export function toMsisdn(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("231")) return digits;
  if (digits.startsWith("0")) return `231${digits.slice(1)}`;
  return `231${digits}`;
}

function providerLabel(method: CollectionMethod): string {
  return method === "orange" ? "Orange Money" : "MTN Mobile Money";
}

function classifyError(method: CollectionMethod, err: unknown): Error {
  if (
    err instanceof CollectionUnavailable ||
    err instanceof CollectionRejected ||
    err instanceof CollectionUncertain
  ) {
    return err;
  }
  if (err instanceof TolaUncertain) return new CollectionUncertain(err.message);
  if (err instanceof PaymentStubForbidden) return new CollectionUnavailable(method, err.message);
  const status = (err as { statusCode?: number }).statusCode;
  // No HTTP status at all = the request never got an answer. It may have landed.
  if (status === undefined && !(err instanceof MtnApiError)) {
    return new CollectionUncertain((err as Error).message ?? "No response from provider");
  }
  // 5xx, auth failures and network errors mean the rail is down, not that
  // the payer did something wrong.
  if (status === undefined || status >= 500 || status === 401 || status === 403) {
    return new CollectionUnavailable(method, (err as Error).message ?? "Provider unavailable");
  }
  return new CollectionRejected((err as Error).message, status === 409 ? 409 : 400);
}
