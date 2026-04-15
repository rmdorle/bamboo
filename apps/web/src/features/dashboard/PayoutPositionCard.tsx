import { motion } from "framer-motion";
import type { DashboardGroup } from "./types";

interface Props {
  group: DashboardGroup;
}

const DAYS_BY_FREQUENCY = {
  weekly: 7,
  biweekly: 14,
  monthly: 30,
} as const;

export function PayoutPositionCard({ group }: Props) {
  const totalMembers = group.maxMembers;
  const roundsAhead = Math.max(
    0,
    group.payoutPosition - (group.currentRound?.roundNumber ?? 1),
  );
  const daysPerRound = DAYS_BY_FREQUENCY[group.frequency];
  const daysToPayout = roundsAhead * daysPerRound;
  const weeksToPayout = Math.max(0, Math.round(daysToPayout / 7));

  const progressPct =
    totalMembers > 0
      ? Math.min(100, Math.round(((group.payoutPosition - 1) / Math.max(1, totalMembers - 1)) * 100))
      : 0;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
      className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion md:p-8"
    >
      <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-500">
        Your position · {group.name}
      </p>
      <div className="mt-3 flex items-baseline gap-1">
        <span className="tabular font-mono text-5xl font-semibold tracking-tighter text-zinc-900 leading-none">
          #{group.payoutPosition}
        </span>
        <span className="tabular font-mono text-sm text-zinc-500">/ {totalMembers}</span>
      </div>
      <p className="mt-4 max-w-[42ch] text-sm leading-relaxed text-zinc-600">
        {roundsAhead === 0
          ? "You're up — this round's payout is yours."
          : `Your payout comes around in about ${weeksToPayout} week${weeksToPayout === 1 ? "" : "s"}.`}
      </p>

      <div className="mt-6">
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
          <motion.div
            className="absolute inset-y-0 left-0 rounded-full bg-accent"
            initial={{ width: 0 }}
            animate={{ width: `${progressPct}%` }}
            transition={{ type: "spring", stiffness: 100, damping: 20 }}
          />
        </div>
        <div className="mt-2 flex justify-between font-mono text-[10px] uppercase tracking-widest text-zinc-400">
          <span>start</span>
          <span>last payout</span>
        </div>
      </div>
    </motion.article>
  );
}
