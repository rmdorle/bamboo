import { motion } from "framer-motion";
import { CalendarDot } from "@phosphor-icons/react";
import type { DashboardGroup } from "./types";

interface Props {
  group: DashboardGroup;
  usdToLrd: number | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function NextPaymentCard({ group, usdToLrd }: Props) {
  if (!group.currentRound) return null;

  const due = new Date(group.currentRound.dueDate);
  const daysLeft = Math.max(0, Math.ceil((due.getTime() - Date.now()) / MS_PER_DAY));
  const amountNum = Number(group.contributionAmount);

  const primary =
    group.currency === "USD"
      ? `$${amountNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `L$${amountNum.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

  let secondary: string | null = null;
  if (usdToLrd && usdToLrd > 0) {
    if (group.currency === "USD") {
      const lrd = amountNum * usdToLrd;
      secondary = `= L$${lrd.toLocaleString(undefined, { maximumFractionDigits: 0 })} today`;
    } else {
      const usd = amountNum / usdToLrd;
      secondary = `= $${usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} today`;
    }
  }

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
      className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion md:p-8"
    >
      <div className="flex items-center gap-2 text-zinc-500">
        <CalendarDot size={14} weight="regular" />
        <span className="font-mono text-[10px] uppercase tracking-widest">Next payment</span>
      </div>
      <p className="mt-3 font-mono text-xs text-zinc-500">{group.name}</p>
      <h3 className="mt-1 tabular font-semibold tracking-tighter text-zinc-900 text-5xl leading-none">
        {primary}
      </h3>
      {secondary && (
        <p className="mt-2 tabular font-mono text-xs text-zinc-500">{secondary}</p>
      )}
      <div className="mt-6 flex items-end justify-between border-t border-zinc-100 pt-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">Due</p>
          <p className="mt-1 text-sm text-zinc-900 tabular">
            {due.toLocaleDateString(undefined, {
              month: "short",
              day: "2-digit",
              year: "numeric",
            })}
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
            Time left
          </p>
          <p
            className={
              "mt-1 tabular font-mono text-sm " +
              (daysLeft <= 3 ? "text-rose-600" : "text-zinc-900")
            }
          >
            {daysLeft === 0 ? "Due today" : `${daysLeft}d`}
          </p>
        </div>
      </div>
    </motion.article>
  );
}
