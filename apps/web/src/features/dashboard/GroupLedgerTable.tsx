import { CheckCircle, Clock, Circle } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import type { GroupLedger, LedgerContributionStatus } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  ledger: GroupLedger;
}

export function GroupLedgerTable({ ledger }: Props) {
  return (
    <div className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion md:p-8">
      <header className="flex items-end justify-between border-b border-zinc-100 pb-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
            Round {String(ledger.roundNumber).padStart(2, "0")}
          </p>
          <h3 className="mt-1 text-base font-medium text-zinc-900">{ledger.groupName}</h3>
        </div>
        <Link
          to={`/groups/${ledger.groupId}/rounds/${ledger.roundId}`}
          className="font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-900"
        >
          View round →
        </Link>
      </header>
      <ul className="divide-y divide-zinc-100">
        {ledger.entries.map((e) => (
          <li key={e.userId} className="flex items-center justify-between gap-4 py-3">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 font-mono text-[11px] tabular text-zinc-600">
                {String(e.payoutPosition).padStart(2, "0")}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-900">
                  {e.displayName ?? "Unnamed member"}
                </p>
                <p className="tabular font-mono text-[11px] text-zinc-500">{e.phoneNumber}</p>
              </div>
            </div>
            <StatusPill status={e.contributionStatus} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusPill({ status }: { status: LedgerContributionStatus }) {
  const config = {
    confirmed: {
      label: "Paid",
      icon: <CheckCircle size={12} weight="fill" />,
      classes: "bg-emerald-50 text-emerald-700 border-emerald-100",
    },
    paid_out: {
      label: "Paid out",
      icon: <CheckCircle size={12} weight="fill" />,
      classes: "bg-emerald-50 text-emerald-700 border-emerald-100",
    },
    pending: {
      label: "Pending",
      icon: <Clock size={12} weight="regular" />,
      classes: "bg-amber-50 text-amber-800 border-amber-100",
    },
    missed: {
      label: "Missed",
      icon: <Circle size={10} weight="regular" />,
      classes: "bg-rose-50 text-rose-700 border-rose-100",
    },
    cured: {
      label: "Late paid",
      icon: <CheckCircle size={12} weight="fill" />,
      classes: "bg-teal-50 text-teal-700 border-teal-100",
    },
    missing: {
      label: "Missing",
      icon: <Circle size={10} weight="regular" />,
      classes: "bg-rose-50 text-rose-700 border-rose-100",
    },
    failed: {
      label: "Failed",
      icon: <Circle size={10} weight="regular" />,
      classes: "bg-rose-50 text-rose-700 border-rose-100",
    },
  }[status];

  if (!config) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        config.classes,
      )}
    >
      {config.icon}
      {config.label}
    </span>
  );
}
