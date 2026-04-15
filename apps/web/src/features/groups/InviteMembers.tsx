import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Plus, UserPlus, Users } from "@phosphor-icons/react";
import { PhoneInput } from "../auth/PhoneInput";
import { inviteMember } from "./api";
import type { GroupWithMembers } from "./types";
import { api } from "../../lib/api";
import { ReliabilityBadge, ReliabilitySnapshot } from "../../components/ReliabilityBadge";

interface ReliabilityLookup {
  exists: boolean;
  user?: { id: string; phoneNumber: string; displayName: string | null };
  reliability?: ReliabilitySnapshot;
}

async function lookupByPhone(phoneNumber: string): Promise<ReliabilityLookup> {
  const res = await api.get("/reliability/by-phone", { params: { phoneNumber } });
  return res.data.data as ReliabilityLookup;
}

interface Props {
  group: GroupWithMembers;
}

const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

export function InviteMembers({ group }: Props) {
  const [phone, setPhone] = useState("+231");
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationFn: (phoneNumber: string) => inviteMember(group.id, phoneNumber),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["group", group.id] });
      setPhone("+231");
    },
  });

  const valid = /^\+[1-9]\d{7,14}$/.test(phone);
  const full = group.members.length >= group.maxMembers;

  const lookup = useQuery({
    queryKey: ["reliability-lookup", phone],
    queryFn: () => lookupByPhone(phone),
    enabled: valid,
    staleTime: 30_000,
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-end justify-between border-b border-zinc-200 pb-3">
        <div className="flex items-center gap-2">
          <Users size={18} weight="regular" className="text-zinc-600" />
          <h3 className="text-sm font-medium text-zinc-900">Members</h3>
        </div>
        <span className="tabular font-mono text-xs text-zinc-500">
          {group.members.length} / {group.maxMembers}
        </span>
      </header>

      {group.members.length === 0 ? (
        <EmptyMembers />
      ) : (
        <ul className="divide-y divide-zinc-100">
          <AnimatePresence initial={false}>
            {group.members.map((m, i) => (
              <motion.li
                key={m.id}
                layout
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 8 }}
                transition={{ ...SPRING, delay: i * 0.03 }}
                className="flex items-center justify-between py-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-100 font-mono text-xs text-zinc-600 tabular">
                    {String(m.payoutPosition).padStart(2, "0")}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-zinc-900">
                      {m.user.displayName ?? "Unnamed member"}
                    </p>
                    <p className="tabular font-mono text-[11px] text-zinc-500">
                      {m.user.phoneNumber}
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-700">
                  Invited
                </span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      {!full ? (
        <div className="flex flex-col gap-3 rounded-2.5xl border border-dashed border-zinc-200 p-5">
          <div className="flex items-center gap-2 text-zinc-700">
            <UserPlus size={16} weight="regular" />
            <span className="text-sm font-medium">Invite a member</span>
          </div>
          <PhoneInput value={phone} onChange={setPhone} disabled={mutation.isPending} />
          {valid && lookup.data && lookup.data.exists && lookup.data.reliability && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-900">
                  {lookup.data.user?.displayName ?? "Existing Bamboo member"}
                </p>
                <p className="tabular font-mono text-[11px] text-zinc-500">
                  {lookup.data.reliability.totalExpected > 0
                    ? `${lookup.data.reliability.onTimeCount} of ${lookup.data.reliability.totalExpected} on time`
                    : "No payment history yet"}
                </p>
              </div>
              <ReliabilityBadge reliability={lookup.data.reliability} variant="full" />
            </motion.div>
          )}
          {valid && lookup.data && !lookup.data.exists && (
            <p className="rounded-xl border border-dashed border-zinc-200 px-3 py-2.5 text-xs text-zinc-600">
              New to Bamboo — they'll create an account when they accept the invite.
            </p>
          )}
          <motion.button
            type="button"
            disabled={!valid || mutation.isPending}
            onClick={() => mutation.mutate(phone)}
            whileTap={{ scale: 0.98 }}
            className="flex items-center justify-center gap-2 self-start rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-zinc-800 active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300"
          >
            <Plus size={14} weight="bold" />
            {mutation.isPending ? "Sending invite…" : "Send invite"}
          </motion.button>
          {mutation.isError && (
            <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
              {extractApiError(mutation.error) ?? (mutation.error as Error).message}
            </p>
          )}
        </div>
      ) : (
        <p className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600">
          Group is full. Activate it to start the first round.
        </p>
      )}
    </div>
  );
}

function EmptyMembers() {
  return (
    <div className="flex flex-col items-start gap-2 border-b border-zinc-100 pb-6">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-100">
        <Users size={18} className="text-zinc-400" />
      </div>
      <p className="text-sm font-medium text-zinc-900">No members yet</p>
      <p className="max-w-[42ch] text-xs text-zinc-500">
        Invite people by their Liberian phone number. They'll get an SMS with instructions to join.
      </p>
    </div>
  );
}

function extractApiError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
