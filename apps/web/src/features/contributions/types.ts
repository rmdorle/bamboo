import type { Currency, GroupMemberSummary } from "../groups/types";

export type PaymentMethod = "orange" | "lonestar" | "cash";
export type ContributionStatus = "pending" | "confirmed" | "missed" | "cured" | "paid_out" | "failed";

export interface Contribution {
  id: string;
  roundId: string;
  contributorId: string;
  amount: string;
  currency: Currency;
  paymentMethod: PaymentMethod;
  transactionRef: string | null;
  status: ContributionStatus;
  paidAt: string | null;
  contributor?: {
    id: string;
    phoneNumber: string;
    displayName: string | null;
  };
}

export interface RoundStatus {
  round: {
    id: string;
    roundNumber: number;
    dueDate: string;
    totalExpected: string;
    totalCollected: string;
    status: "pending" | "active" | "completed";
    recipient: {
      id: string;
      phoneNumber: string;
      displayName: string | null;
    };
  };
  group: {
    id: string;
    name: string;
    adminId: string;
    contributionAmount: string;
    currency: Currency;
  };
  confirmed: Contribution[];
  pending: Contribution[];
  missing: Array<{
    member: GroupMemberSummary;
    expectedAmount: string;
  }>;
}
