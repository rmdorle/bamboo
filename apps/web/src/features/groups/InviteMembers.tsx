import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowsClockwise, Plus, Trash, UserPlus, Users, X } from "@phosphor-icons/react";
import { PhoneInput } from "../auth/PhoneInput";
import { inviteMember, removeMember, replaceMember } from "./api";
import type { GroupMemberSummary, GroupWithMembers } from "./types";
import { api } from "../../lib/api";
import { CircleScoreBadge } from "../../components/CircleScoreBadge";
import type { CircleScoreSummary } from "../../components/CircleScoreBadge";

interface ScoreLookup {
  exists: boolean;
  user?: { id: string; phoneNumber: string; displayName: string | null };
  score?: CircleScoreSummary;
}

async function lookupByPhone(phone: string): Promise<ScoreLookup> {
  try {
    const res = await api.get("/score/by-phone", { params: { phone } });
    const data = res.data.data;
    // /score/by-phone returns reduced or tier_only view
    if (!data) return { exists: false };
    return {
      exists: true,
      score: {
        tier: data.tier ?? "silver",
        cyclesCompleted: data.cyclesCompleted,
        onTimeRate: data.onTimeRate,
      },
    };
  } catch {
    return { exists: false };
  }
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
    queryKey: ["score-lookup", phone],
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
              <MemberRow
                key={m.id}
                member={m}
                group={group}
                delay={i * 0.03}
              />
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
          {valid && lookup.data && lookup.data.exists && lookup.data.score && (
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
                  {lookup.data.score.cyclesCompleted != null
                    ? `${lookup.data.score.cyclesCompleted} cycle${lookup.data.score.cyclesCompleted !== 1 ? "s" : ""} completed`
                    : "No payment history yet"}
                </p>
              </div>
              <CircleScoreBadge summary={lookup.data.score} variant="full" />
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

function MemberRow({
  member,
  group,
  delay,
}: {
  member: GroupMemberSummary;
  group: GroupWithMembers;
  delay: number;
}) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"idle" | "replace">("idle");
  const [replacementPhone, setReplacementPhone] = useState("+231");

  const canRemove = group.visibility === "private" && member.userId !== group.adminId;
  const canReplace = member.userId !== group.adminId;

  const removeMut = useMutation({
    mutationFn: () => removeMember(group.id, member.userId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["group", group.id] }),
  });

  const replaceMut = useMutation({
    mutationFn: (phone: string) => replaceMember(group.id, member.userId, phone),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["group", group.id] });
      setMode("idle");
      setReplacementPhone("+231");
    },
  });

  const phoneValid = /^\+[1-9]\d{7,14}$/.test(replacementPhone);
  const busy = removeMut.isPending || replaceMut.isPending;

  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 8 }}
      transition={{ ...SPRING, delay }}
      className="flex flex-col gap-3 py-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-100 font-mono text-xs text-zinc-600 tabular">
            {String(member.payoutPosition).padStart(2, "0")}
          </div>
          <div>
            <p className="text-sm font-medium text-zinc-900">
              {member.user.displayName ?? "Unnamed member"}
            </p>
            <p className="tabular font-mono text-[11px] text-zinc-500">{member.user.phoneNumber}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canReplace && (
            <button
              type="button"
              onClick={() => setMode(mode === "replace" ? "idle" : "replace")}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 transition-all hover:border-zinc-300 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
              title="Replace member"
            >
              <ArrowsClockwise size={12} weight="regular" />
              Replace
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Drop ${member.user.displayName ?? member.user.phoneNumber} from the circle?`)) {
                  removeMut.mutate();
                }
              }}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-100 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-700 transition-all hover:border-rose-200 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
              title="Drop member"
            >
              <Trash size={12} weight="regular" />
              Drop
            </button>
          )}
        </div>
      </div>

      {mode === "replace" && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Replace with
            </span>
            <button
              type="button"
              onClick={() => setMode("idle")}
              className="text-zinc-400 transition-colors hover:text-zinc-700"
            >
              <X size={14} weight="bold" />
            </button>
          </div>
          <PhoneInput value={replacementPhone} onChange={setReplacementPhone} disabled={busy} />
          <button
            type="button"
            disabled={!phoneValid || busy}
            onClick={() => replaceMut.mutate(replacementPhone)}
            className="inline-flex items-center justify-center gap-1 self-start rounded-lg bg-zinc-900 px-3 py-2 text-[11px] font-medium text-white transition-all hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
          >
            {replaceMut.isPending ? "Replacing…" : "Confirm replacement"}
          </button>
          {replaceMut.isError && (
            <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
              {extractApiError(replaceMut.error) ?? (replaceMut.error as Error).message}
            </p>
          )}
        </motion.div>
      )}
      {removeMut.isError && (
        <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
          {extractApiError(removeMut.error) ?? (removeMut.error as Error).message}
        </p>
      )}
    </motion.li>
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
