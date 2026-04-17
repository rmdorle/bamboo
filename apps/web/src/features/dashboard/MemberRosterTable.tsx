import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle, Circle, Clock, Lightning } from "@phosphor-icons/react";
import type { AdminDashboardData, RosterEntry } from "./types";
import { confirmContribution } from "../contributions/api";
import { CircleScoreBadge } from "../../components/CircleScoreBadge";
import { cn } from "../../lib/cn";

interface Props {
  data: AdminDashboardData;
  onQuickRecord: (member: RosterEntry) => void;
}

export function MemberRosterTable({ data, onQuickRecord }: Props) {
  // Sort by circle score descending so highest-trust members surface first
  const sorted = [...data.memberRoster].sort(
    (a, b) => (b.circleScore?.score ?? 0) - (a.circleScore?.score ?? 0),
  );

  return (
    <section>
      <header className="mb-3 flex items-center justify-between border-b border-zinc-200 pb-2">
        <h3 className="text-sm font-medium text-zinc-900">Members</h3>
        <span className="tabular font-mono text-[11px] text-zinc-500">
          {data.memberRoster.length} active
        </span>
      </header>
      <ul className="divide-y divide-zinc-100">
        <AnimatePresence initial={false}>
          {sorted.map((m, i) => (
            <RosterRow
              key={m.userId}
              entry={m}
              currency={data.group.currency}
              index={i}
              roundId={data.currentRound?.id ?? null}
              groupId={data.group.id}
              onQuickRecord={onQuickRecord}
            />
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

function RosterRow({
  entry,
  currency,
  index,
  roundId,
  groupId,
  onQuickRecord,
}: {
  entry: RosterEntry;
  currency: string;
  index: number;
  roundId: string | null;
  groupId: string;
  onQuickRecord: (m: RosterEntry) => void;
}) {
  const qc = useQueryClient();
  const confirmMut = useMutation({
    mutationFn: () => confirmContribution(entry.contributionId!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-dashboard", groupId] });
      if (roundId) qc.invalidateQueries({ queryKey: ["round", groupId, roundId] });
    },
  });

  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 6 }}
      transition={{ type: "spring", stiffness: 100, damping: 20, delay: index * 0.02 }}
      className="flex items-center justify-between gap-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 font-mono text-[11px] tabular text-zinc-600">
          {String(entry.payoutPosition).padStart(2, "0")}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium text-zinc-900">
              {entry.displayName ?? "Unnamed member"}
            </p>
            {entry.circleScore && (
              <CircleScoreBadge
                summary={entry.circleScore}
                showScore={false}
              />
            )}
          </div>
          <p className="tabular font-mono text-[11px] text-zinc-500">{entry.phoneNumber}</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="text-right">
          <StatusPill status={entry.contributionStatus} />
          {entry.amount && (
            <p className="mt-1 tabular font-mono text-[11px] text-zinc-500">
              {Number(entry.amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}{" "}
              <span className="uppercase tracking-widest text-zinc-400">{currency}</span>
            </p>
          )}
        </div>
        {entry.contributionStatus === "missing" && (
          <button
            type="button"
            onClick={() => onQuickRecord(entry)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 transition-all hover:border-zinc-300 hover:text-zinc-900 active:-translate-y-[1px]"
          >
            <Lightning size={12} weight="regular" />
            Record
          </button>
        )}
        {entry.contributionStatus === "pending" && entry.contributionId && (
          <button
            type="button"
            disabled={confirmMut.isPending}
            onClick={() => confirmMut.mutate()}
            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300"
          >
            <CheckCircle size={12} weight="fill" />
            {confirmMut.isPending ? "Confirming…" : "Confirm"}
          </button>
        )}
      </div>
    </motion.li>
  );
}

function StatusPill({ status }: { status: RosterEntry["contributionStatus"] }) {
  const config = {
    confirmed: {
      label: "Paid",
      icon: <CheckCircle size={10} weight="fill" />,
      cls: "bg-emerald-50 text-emerald-700 border-emerald-100",
    },
    cured: {
      label: "Late paid",
      icon: <CheckCircle size={10} weight="fill" />,
      cls: "bg-teal-50 text-teal-700 border-teal-100",
    },
    paid_out: {
      label: "Paid out",
      icon: <CheckCircle size={10} weight="fill" />,
      cls: "bg-emerald-50 text-emerald-700 border-emerald-100",
    },
    pending: {
      label: "Pending",
      icon: <Clock size={10} weight="regular" />,
      cls: "bg-amber-50 text-amber-800 border-amber-100",
    },
    missed: {
      label: "Missed",
      icon: <Circle size={8} weight="regular" />,
      cls: "bg-rose-50 text-rose-700 border-rose-100",
    },
    missing: {
      label: "Missing",
      icon: <Circle size={8} weight="regular" />,
      cls: "bg-rose-50 text-rose-700 border-rose-100",
    },
    failed: {
      label: "Failed",
      icon: <Circle size={8} weight="regular" />,
      cls: "bg-rose-50 text-rose-700 border-rose-100",
    },
  }[status];
  if (!config) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        config.cls,
      )}
    >
      {config.icon}
      {config.label}
    </span>
  );
}
