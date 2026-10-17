import crypto from "crypto";
import { disburseTransfer, getDisbursementStatus, MtnApiError } from "./mtn.service.js";
import { mapMtnStatus, toMsisdn, type CollectionStatus } from "./collectionProvider.service.js";
import {
  assertStubAllowed,
  mtnCallbackUrl,
  PaymentStubForbidden,
  railFor,
  type Rail,
} from "../lib/paymentConfig.js";
import { checkTola, newTolaReference, startTolaTransaction, TolaUncertain } from "./tolaRail.service.js";

/** The operator the money goes to. */
export type DisbursementProvider = "mtn" | "orange";

export interface DisbursementRequest {
  provider: DisbursementProvider;
  rail: Rail;
  recipientMsisdn: string;
  amount: number;
  currency: "USD" | "LRD";
  /** Our reference for this transfer. Persist it before calling. */
  referenceId: string;
}

export interface DisbursementResult {
  provider: DisbursementProvider;
  confirmationRef: string;
  /**
   * "accepted": the provider queued the transfer; the outcome arrives later
   * via checkDisbursement. "succeeded": final success already known (stubs).
   */
  status: "accepted" | "succeeded";
  providerMessage?: string;
}

export interface DisbursementCheck {
  status: CollectionStatus;
  providerTxnId?: string;
  reason?: string;
}

/**
 * The rail cannot be used right now. `retryable` = the transfer may or may
 * not have reached the provider (timeout, 5xx), so the caller must look the
 * reference up before deciding it failed. Not retryable = definitely not sent.
 */
export class DisbursementUnavailable extends Error {
  constructor(
    public provider: DisbursementProvider,
    message: string,
    public retryable = false,
  ) {
    super(message);
    this.name = "DisbursementUnavailable";
  }
}

/** The provider rejected the transfer outright (4xx). Nothing was sent. */
export class DisbursementRejected extends Error {
  constructor(public provider: DisbursementProvider, message: string) {
    super(message);
    this.name = "DisbursementRejected";
  }
}

export function isDisbursementAvailable(provider: DisbursementProvider): boolean {
  return railFor(provider) !== null;
}

/** Pick the rail and mint a reference in the format it needs. Persist both before dispatch. */
export function prepareDisbursement(provider: DisbursementProvider): { rail: Rail; referenceId: string } {
  const rail = railFor(provider);
  if (!rail) {
    throw new DisbursementUnavailable(provider, `${provider === "orange" ? "Orange Money" : "MTN"} payouts are not available yet`);
  }
  return { rail, referenceId: newDisbursementReference(rail) };
}

export function newDisbursementReference(rail: Rail): string {
  return rail === "tola" ? newTolaReference() : crypto.randomUUID();
}

/**
 * When the provider says it never saw a reference, may we re-send with the
 * SAME one? MTN: yes, and we must (it dedupes on X-Reference-Id). Tola: no,
 * the "not found" answer burned the reference for 48h, so mint a new one.
 */
export function mustRotateReferenceOnResend(rail: Rail): boolean {
  return rail === "tola";
}

export async function initiateDisbursement(req: DisbursementRequest): Promise<DisbursementResult> {
  if (req.rail === "tola") return initiateTola(req);
  if (req.provider === "mtn") return initiateMtn(req);
  return initiateOrangeStub(req);
}

export async function checkDisbursement(
  provider: DisbursementProvider,
  referenceId: string,
  rail: Rail,
  opts: { createdAt: Date },
): Promise<DisbursementCheck> {
  if (rail === "tola") {
    try {
      const c = await checkTola(referenceId, opts);
      return { status: c.status, providerTxnId: c.providerTxnId, reason: c.reason };
    } catch (err) {
      if (err instanceof PaymentStubForbidden) throw new DisbursementUnavailable(provider, err.message);
      throw err;
    }
  }

  if (provider === "mtn") {
    try {
      const s = await getDisbursementStatus(referenceId);
      return {
        status:        mapMtnStatus(s.status),
        providerTxnId: s.financialTransactionId,
        reason:        s.reason,
      };
    } catch (err) {
      if (err instanceof MtnApiError && err.statusCode === 404) return { status: "not_found" };
      if (err instanceof PaymentStubForbidden) {
        throw new DisbursementUnavailable("mtn", err.message);
      }
      throw err;
    }
  }

  // Orange on the mock rail (development only).
  try {
    assertStubAllowed("Orange Money disbursement status");
  } catch (err) {
    throw new DisbursementUnavailable("orange", (err as Error).message);
  }
  return { status: "succeeded", providerTxnId: `orange-stub-${referenceId}` };
}

async function initiateTola(req: DisbursementRequest): Promise<DisbursementResult> {
  let res;
  try {
    res = await startTolaTransaction({
      type: "disbursement",
      operator: req.provider,
      msisdn: toMsisdn(req.recipientMsisdn),
      amount: req.amount,
      currency: req.currency,
      reference: req.referenceId,
    });
  } catch (err) {
    if (err instanceof TolaUncertain) throw new DisbursementUnavailable(req.provider, err.message, true);
    if (err instanceof PaymentStubForbidden) throw new DisbursementUnavailable(req.provider, err.message);
    // fetch-level failure before any answer: may have landed
    throw new DisbursementUnavailable(req.provider, (err as Error).message, true);
  }
  switch (res.kind) {
    case "accepted":
      return { provider: req.provider, confirmationRef: req.referenceId, status: "accepted" };
    case "unavailable":
      throw new DisbursementUnavailable(req.provider, res.message, false);
    case "rejected":
      throw new DisbursementRejected(req.provider, `Tola error ${res.code}: ${res.message}`);
  }
}

async function initiateMtn(req: DisbursementRequest): Promise<DisbursementResult> {
  try {
    const referenceId = await disburseTransfer({
      referenceId: req.referenceId,
      msisdn:      toMsisdn(req.recipientMsisdn),
      amount:      req.amount,
      currency:    req.currency,
      externalId:  req.referenceId,
      callbackUrl: mtnCallbackUrl(),
    });
    return { provider: "mtn", confirmationRef: referenceId, status: "accepted" };
  } catch (err) {
    if (err instanceof PaymentStubForbidden) {
      throw new DisbursementUnavailable("mtn", err.message);
    }
    if (err instanceof MtnApiError) {
      if (err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 401 && err.statusCode !== 403) {
        throw new DisbursementRejected("mtn", err.message);
      }
      // Auth errors never reach the transfer endpoint; 5xx might have.
      throw new DisbursementUnavailable("mtn", err.message, err.statusCode >= 500);
    }
    // Network failure: the request may have landed.
    throw new DisbursementUnavailable("mtn", (err as Error).message, true);
  }
}

async function initiateOrangeStub(req: DisbursementRequest): Promise<DisbursementResult> {
  try {
    assertStubAllowed("Orange Money disbursement");
  } catch (err) {
    throw new DisbursementUnavailable("orange", (err as Error).message);
  }
  return {
    provider:        "orange",
    confirmationRef: req.referenceId,
    status:          "succeeded",
    providerMessage: "stub-succeeded",
  };
}
