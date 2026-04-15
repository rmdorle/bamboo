import { api } from "../../lib/api";
import type { Contribution, PaymentMethod } from "../contributions/types";

export type PaymentProvider = Exclude<PaymentMethod, "cash">;

export interface InitiateResponse {
  contribution: Contribution;
  transactionRef: string | null;
  status: "pending" | "confirmed" | "failed";
}

export interface StatusResponse {
  transactionRef: string;
  provider: PaymentProvider;
  status: "pending" | "confirmed" | "failed";
  providerMessage?: string | null;
  contribution: Contribution | null;
}

export async function initiatePayment(payload: {
  roundId: string;
  paymentMethod: PaymentProvider;
  amount: number;
}) {
  const res = await api.post("/payments/initiate", payload);
  return res.data.data as InitiateResponse;
}

export async function getPaymentStatus(
  transactionRef: string,
  provider: PaymentProvider,
) {
  const res = await api.get(`/payments/${encodeURIComponent(transactionRef)}/status`, {
    params: { provider },
  });
  return res.data.data as StatusResponse;
}

export function isProviderUnavailable(err: unknown): boolean {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { status?: number } }).response;
    return r?.status === 503;
  }
  return false;
}
