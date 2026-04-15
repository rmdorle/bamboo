import { api } from "../../lib/api";
import type { Contribution, PaymentMethod, RoundStatus } from "./types";
import type { Currency } from "../groups/types";

export interface RecordContributionPayload {
  roundId: string;
  contributorId: string;
  amount: number;
  currency: Currency;
  paymentMethod: PaymentMethod;
  transactionRef?: string;
}

export async function recordContribution(payload: RecordContributionPayload) {
  const res = await api.post("/contributions", payload);
  return res.data.data as Contribution;
}

export async function confirmContribution(id: string) {
  const res = await api.patch(`/contributions/${id}/confirm`);
  return res.data.data as Contribution;
}

export async function getRoundStatus(groupId: string, roundId: string) {
  const res = await api.get(`/groups/${groupId}/rounds/${roundId}/contributions`);
  return res.data.data as RoundStatus;
}
