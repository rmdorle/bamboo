// Mock data for the susu dashboard — swap for real queries in Phase 2.

export interface DashboardMember {
  id: string;
  name: string;
  initials: string;
  payoutPosition: number;
  paidMonths: number; // number of months this member has contributed on-time in the round
}

export interface SusuDashboardMock {
  currentUserId: string;
  groupName: string;
  currency: "USD" | "LRD";
  contributionAmount: number;
  totalMonths: number;
  currentMonth: number;
  monthlyPayout: number;
  members: DashboardMember[];
}

export const mockDashboard: SusuDashboardMock = {
  currentUserId: "u3",
  groupName: "Sinkor Market Circle",
  currency: "USD",
  contributionAmount: 50,
  totalMonths: 5,
  currentMonth: 3,
  monthlyPayout: 250,
  members: [
    { id: "u1", name: "Massa Johnson", initials: "MJ", payoutPosition: 1, paidMonths: 3 },
    { id: "u2", name: "Fatu Kamara", initials: "FK", payoutPosition: 2, paidMonths: 3 },
    { id: "u3", name: "Robert Dorley", initials: "RD", payoutPosition: 3, paidMonths: 2 },
    { id: "u4", name: "Korto Beyan", initials: "KB", payoutPosition: 4, paidMonths: 2 },
    { id: "u5", name: "Emmanuel Weah", initials: "EW", payoutPosition: 5, paidMonths: 3 },
  ],
};
