import { api } from "../../lib/api";
import type { Currency, Frequency, GroupWithMembers, GroupMemberSummary } from "./types";

export interface CreateGroupPayload {
  name: string;
  description?: string;
  contributionAmount: number;
  currency: Currency;
  frequency: Frequency;
  maxMembers: number;
  visibility?: "private" | "public";
  joinDeadline?: string;
  recurring?: boolean;
  durationMonths?: number;
}

export async function createGroup(payload: CreateGroupPayload) {
  const res = await api.post("/groups", payload);
  return res.data.data as GroupWithMembers;
}

export async function getGroup(id: string) {
  const res = await api.get(`/groups/${id}`);
  return res.data.data as GroupWithMembers;
}

export async function inviteMember(groupId: string, phoneNumber: string) {
  const res = await api.post(`/groups/${groupId}/members`, { phoneNumber });
  return res.data.data;
}

export async function updatePositions(
  groupId: string,
  orderedUserIds: string[],
  randomize = false,
) {
  const res = await api.put(`/groups/${groupId}/positions`, {
    orderedUserIds,
    randomize,
  });
  return res.data.data as GroupMemberSummary[];
}

export async function activateGroup(groupId: string) {
  const res = await api.post(`/groups/${groupId}/activate`);
  return res.data.data;
}

export async function removeMember(groupId: string, userId: string) {
  const res = await api.delete(`/groups/${groupId}/members/${userId}`);
  return res.data.data as { removed: true; position: number };
}

export async function replaceMember(groupId: string, userId: string, phoneNumber: string) {
  const res = await api.post(`/groups/${groupId}/members/${userId}/replace`, {
    phoneNumber,
  });
  return res.data.data as { member: GroupMemberSummary };
}
