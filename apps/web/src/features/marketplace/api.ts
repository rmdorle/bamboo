import { api } from "../../lib/api";

export interface MarketplaceGroup {
  id: string;
  name: string;
  description: string | null;
  contributionAmount: string;
  currency: "USD" | "LRD";
  frequency: "weekly" | "biweekly" | "monthly";
  maxMembers: number;
  memberCount: number;
  seatsLeft: number;
  joinDeadline: string | null;
  deadlineHoursLeft: number | null;
  admin: { id: string; displayName: string | null };
  createdAt: string;
}

export async function listMarketplaceGroups(): Promise<MarketplaceGroup[]> {
  const res = await api.get("/marketplace/groups");
  return res.data.data;
}

export async function joinMarketplaceGroup(groupId: string): Promise<void> {
  await api.post(`/marketplace/groups/${groupId}/join`);
}
