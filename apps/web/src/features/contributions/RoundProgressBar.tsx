import { motion } from "framer-motion";
import type { Currency } from "../groups/types";

interface Props {
  collected: number;
  expected: number;
  currency: Currency;
}

export function RoundProgressBar({ collected, expected, currency }: Props) {
  const pct = expected > 0 ? Math.min(100, Math.round((collected / expected) * 100)) : 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className="tabular font-mono text-2xl font-semibold tracking-tight text-zinc-900">
            {collected.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
          <span className="font-mono text-xs uppercase tracking-widest text-zinc-400">
            {currency}
          </span>
        </div>
        <span className="tabular font-mono text-xs text-zinc-500">
          of {expected.toLocaleString(undefined, { maximumFractionDigits: 2 })} · {pct}%
        </span>
      </div>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-100">
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full bg-accent"
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ type: "spring", stiffness: 100, damping: 20 }}
        />
      </div>
    </div>
  );
}
