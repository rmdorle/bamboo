export type Currency = "USD" | "LRD";
export type Frequency = "weekly" | "biweekly" | "monthly";
export type GroupStatus = "forming" | "active" | "completed";
export type GroupVisibility = "private" | "public";

export interface GroupMemberSummary {
  id: string;
  userId: string;
  payoutPosition: number;
  status: "active" | "removed";
  user: {
    id: string;
    phoneNumber: string;
    displayName: string | null;
  };
}

export interface GroupWithMembers {
  id: string;
  name: string;
  adminId: string;
  contributionAmount: string;
  currency: Currency;
  frequency: Frequency;
  maxMembers: number;
  status: GroupStatus;
  visibility?: GroupVisibility;
  description?: string | null;
  joinDeadline?: string | null;
  createdAt: string;
  members: GroupMemberSummary[];
  currentRound: {
    id: string;
    roundNumber: number;
    recipientId: string;
    dueDate: string;
    totalExpected: string;
    totalCollected: string;
    status: "pending" | "active" | "completed";
  } | null;
}
