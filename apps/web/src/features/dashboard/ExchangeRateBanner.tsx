import { WarningCircle, CurrencyCircleDollar } from "@phosphor-icons/react";
import type { AdminDashboardData } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  rate: AdminDashboardData["exchangeRate"];
}

export function ExchangeRateBanner({ rate }: Props) {
  if (!rate) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3">
        <CurrencyCircleDollar size={16} weight="regular" className="text-zinc-500" />
        <p className="text-xs text-zinc-600">No exchange rate recorded yet.</p>
      </div>
    );
  }

  const numRate = Number(rate.usdToLrd);
  const recordedAt = new Date(rate.recordedAt);
  const hoursAgo = Math.round((Date.now() - recordedAt.getTime()) / (60 * 60 * 1000));

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl border px-4 py-3",
        rate.isStale
          ? "border-amber-200 bg-amber-50/60"
          : "border-zinc-200 bg-white",
      )}
    >
      <div className="flex items-center gap-3">
        {rate.isStale ? (
          <WarningCircle size={16} weight="regular" className="text-amber-600" />
        ) : (
          <CurrencyCircleDollar size={16} weight="regular" className="text-zinc-500" />
        )}
        <div>
          <p className="tabular font-mono text-sm text-zinc-900">
            1 USD ={" "}
            <span className="font-semibold">
              L$
              {numRate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </p>
          <p
            className={cn(
              "tabular font-mono text-[10px] uppercase tracking-widest",
              rate.isStale ? "text-amber-700" : "text-zinc-400",
            )}
          >
            {rate.isStale
              ? `Rate is stale · recorded ${hoursAgo}h ago`
              : `Recorded ${hoursAgo}h ago`}
          </p>
        </div>
      </div>
    </div>
  );
}
