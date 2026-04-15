import type { Currency, Frequency, GroupStatus } from "../groups/types";
import type { ContributionStatus, PaymentMethod } from "../contributions/types";
import type { ReliabilitySnapshot } from "../../components/ReliabilityBadge";

export interface DashboardGroup {
  id: string;
  name: string;
  adminId: string;
  contributionAmount: string;
  currency: Currency;
  frequency: Frequency;
  maxMembers: number;
  status: GroupStatus;
  payoutPosition: number;
  currentRound: {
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
  } | null;
}

export interface ContributionHistoryEntry {
  id: string;
  amount: string;
  currency: Currency;
  paymentMethod: PaymentMethod;
  transactionRef: string | null;
  status: ContributionStatus;
  paidAt: string | null;
  round: {
    id: string;
    roundNumber: number;
    group: { id: string; name: string; currency: Currency };
  };
}

export type LedgerContributionStatus = ContributionStatus | "missing";

export interface LedgerEntry {
  userId: string;
  displayName: string | null;
  phoneNumber: string;
  payoutPosition: number;
  contributionStatus: LedgerContributionStatus;
  amount: string | null;
  paidAt: string | null;
  transactionRef: string | null;
}

export interface GroupLedger {
  groupId: string;
  groupName: string;
  roundId: string;
  roundNumber: number;
  entries: LedgerEntry[];
}

export interface MemberDashboardData {
  reliability: ReliabilitySnapshot & { userId: string };
  allGroups: DashboardGroup[];
  nextDueDate: string | null;
  contributionHistory: ContributionHistoryEntry[];
  currentRoundLedger: GroupLedger[];
}

export interface RosterEntry {
  userId: string;
  displayName: string | null;
  phoneNumber: string;
  payoutPosition: number;
  contributionStatus: LedgerContributionStatus;
  contributionId: string | null;
  amount: string | null;
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
  transactionRef: string | null;
  reliability: ReliabilitySnapshot & { userId: string };
}

export interface AdminDashboardData {
  group: {
    id: string;
    name: string;
    adminId: string;
    contributionAmount: string;
    currency: Currency;
    frequency: Frequency;
    maxMembers: number;
    status: GroupStatus;
  };
  currentRound: {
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
  } | null;
  memberRoster: RosterEntry[];
  exchangeRate: {
    id: string;
    usdToLrd: string;
    recordedAt: string;
    isStale: boolean;
  } | null;
  summary: {
    totalCollected: string;
    totalExpected: string;
    percentComplete: number;
  };
}
