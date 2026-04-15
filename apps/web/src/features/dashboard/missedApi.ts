import { api } from "../../lib/api";

export interface MissedPayment {
  member: {
    userId: string;
    phoneNumber: string;
    displayName: string | null;
  };
  group: {
    id: string;
    name: string;
    adminId: string;
    contributionAmount: string;
    currency: "USD" | "LRD";
    admin: {
      phoneNumber: string;
      displayName: string | null;
    };
  };
  round: {
    id: string;
    roundNumber: number;
    dueDate: string;
    daysOverdue: number;
  };
}

export async function getMissedPayments(groupId: string) {
  const res = await api.get(`/admin/groups/${groupId}/missed`);
  return res.data.data as MissedPayment[];
}

export async function resendMissedReminder(encodedId: string) {
  const res = await api.post(`/admin/contributions/${encodeURIComponent(encodedId)}/resend-reminder`);
  return res.data.data as MissedPayment;
}
