import { motion } from "framer-motion";
import { cn } from "../../lib/cn";
import type { PaymentProvider } from "./api";

export type MobileMoneyProvider = "orange" | "lonestar" | "both";

interface Props {
  preferred: MobileMoneyProvider;
  value: PaymentProvider;
  onChange: (value: PaymentProvider) => void;
  disabled?: boolean;
}

const META: Record<PaymentProvider, { label: string; hint: string }> = {
  orange: { label: "Orange Money", hint: "USSD push to your phone" },
  lonestar: { label: "Lonestar Cell", hint: "MobileMoney confirmation" },
};

export function PaymentMethodSelector({ preferred, value, onChange, disabled }: Props) {
  const available: PaymentProvider[] =
    preferred === "both" ? ["orange", "lonestar"] : [preferred];

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-zinc-800">Payment method</span>
      <div
        className={cn(
          "grid gap-2",
          available.length === 2 ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        {available.map((p) => {
          const active = value === p;
          return (
            <motion.button
              type="button"
              key={p}
              whileTap={{ scale: 0.98 }}
              disabled={disabled}
              onClick={() => onChange(p)}
              className={cn(
                "flex flex-col items-start gap-1 rounded-xl border px-4 py-3 text-left transition-all",
                active
                  ? "border-accent bg-accent/5 shadow-[0_0_0_4px_rgba(4,120,87,0.06)]"
                  : "border-zinc-200 bg-white hover:border-zinc-300",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <span className={cn("text-sm font-medium", active ? "text-accent" : "text-zinc-900")}>
                {META[p].label}
              </span>
              <span className="text-[11px] text-zinc-500">{META[p].hint}</span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
