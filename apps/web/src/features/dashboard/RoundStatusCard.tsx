import { motion } from "framer-motion";
import type { AdminDashboardData } from "./types";

interface Props {
  data: AdminDashboardData;
  missedCount?: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function RoundStatusCard({ data, missedCount = 0 }: Props) {
  if (!data.currentRound) {
    return (
      <div className="rounded-2.5xl border border-dashed border-zinc-200 p-8">
        <p className="text-sm text-zinc-600">No active round yet.</p>
        <p className="mt-1 text-xs text-zinc-500">Activate the group to start round 1.</p>
      </div>
    );
  }

  const due = new Date(data.currentRound.dueDate);
  const daysLeft = Math.ceil((due.getTime() - Date.now()) / MS_PER_DAY);
  const pct = data.summary.percentComplete;
  const collected = Number(data.summary.totalCollected);
  const expected = Number(data.summary.totalExpected);

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
      className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion md:p-8"
    >
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              Round {String(data.currentRound.roundNumber).padStart(2, "0")}
            </p>
            {missedCount > 0 && (
              <span className="tabular inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
                {missedCount} missed
              </span>
            )}
          </div>
          <h3 className="mt-2 text-3xl font-semibold tracking-tighter text-zinc-900 leading-none">
            {data.currentRound.recipient.displayName ??
              data.currentRound.recipient.phoneNumber}
          </h3>
          <p className="mt-1 text-xs text-zinc-500">recipient</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
            Due
          </p>
          <p className="mt-1 tabular font-mono text-sm text-zinc-900">
            {due.toLocaleDateString(undefined, {
              month: "short",
              day: "2-digit",
              year: "numeric",
            })}
          </p>
          <p
            className={
              "tabular font-mono text-[11px] " +
              (daysLeft <= 3 ? "text-rose-600" : "text-zinc-500")
            }
          >
            {daysLeft <= 0 ? "due now" : `${daysLeft}d left`}
          </p>
        </div>
      </div>

      <div className="mt-8">
        <div className="flex items-baseline justify-between">
          <div className="flex items-baseline gap-2">
            <span className="tabular font-mono text-3xl font-semibold tracking-tight text-zinc-900">
              {collected.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
            <span className="font-mono text-xs uppercase tracking-widest text-zinc-400">
              {data.group.currency}
            </span>
          </div>
          <span className="tabular font-mono text-xs text-zinc-500">
            of {expected.toLocaleString(undefined, { maximumFractionDigits: 2 })} · {pct}%
          </span>
        </div>
        <div className="relative mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100">
          <motion.div
            className="absolute inset-y-0 left-0 rounded-full bg-accent"
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ type: "spring", stiffness: 100, damping: 20 }}
          />
        </div>
      </div>
    </motion.article>
  );
}
