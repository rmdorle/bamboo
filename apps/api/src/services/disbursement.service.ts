import crypto from "crypto";
import { disburseTransfer, MtnApiError } from "./mtn.service.js";

export type DisbursementProvider = "mtn" | "orange";

export interface DisbursementRequest {
  provider: DisbursementProvider;
  recipientMsisdn: string;
  amount: number;
  currency: "USD" | "LRD";
  externalRef: string;
}

export interface DisbursementResult {
  provider: DisbursementProvider;
  confirmationRef: string;
  status: "accepted" | "pending";
  providerMessage?: string;
}

export class DisbursementUnavailable extends Error {
  constructor(
    public provider: DisbursementProvider,
    message: string,
  ) {
    super(message);
    this.name = "DisbursementUnavailable";
  }
}

/**
 * Dispatch a payout. In production these call the MTN MoMo Disbursements API
 * and the Orange Money Liberia B2C API respectively. Here we keep deterministic
 * stubs so the payout engine has a real return contract to work against.
 * Every call returns a confirmation ref even on "pending" so we can audit it.
 */
export async function initiateDisbursement(req: DisbursementRequest): Promise<DisbursementResult> {
  if (req.provider === "mtn") return initiateMtn(req);
  return initiateOrange(req);
}

async function initiateMtn(req: DisbursementRequest): Promise<DisbursementResult> {
  try {
    const referenceId = await disburseTransfer({
      msisdn:     req.recipientMsisdn,
      amount:     req.amount,
      currency:   req.currency,
      externalId: req.externalRef,
    });
    return {
      provider:        "mtn",
      confirmationRef: referenceId,
      status:          "accepted",
    };
  } catch (err) {
    if (err instanceof MtnApiError) {
      throw new DisbursementUnavailable("mtn", err.message);
    }
    throw err;
  }
}

async function initiateOrange(req: DisbursementRequest): Promise<DisbursementResult> {
  const token = process.env.ORANGE_DISBURSEMENT_TOKEN;
  if (!token) {
    return {
      provider: "orange",
      confirmationRef: `orange-disb-${crypto.randomUUID()}`,
      status: "accepted",
      providerMessage: "stub-accepted",
    };
  }
  // TODO: POST to Orange Money Liberia B2C API.
  return {
    provider: "orange",
    confirmationRef: `orange-disb-${req.externalRef}`,
    status: "accepted",
  };
}
