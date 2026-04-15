import { api } from "../../lib/api";
import type { AdminDashboardData, MemberDashboardData } from "./types";

export async function getMemberDashboard() {
  const res = await api.get("/dashboard/member");
  return res.data.data as MemberDashboardData;
}

export async function getAdminDashboard(groupId: string) {
  const res = await api.get(`/dashboard/admin/${groupId}`);
  return res.data.data as AdminDashboardData;
}
