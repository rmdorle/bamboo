import { useMemo, useState } from "react";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import type { ContributionHistoryEntry } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  items: ContributionHistoryEntry[];
}

type SortKey = "date" | "amount" | "status";

const METHOD_LABEL = {
  orange: "Orange Money",
  lonestar: "Lonestar Cell",
  cash: "Cash",
};

export function ContributionHistoryTable({ items }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [asc, setAsc] = useState(false);

  const sorted = useMemo(() => {
    const copy = items.slice();
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "date") {
        const at = a.paidAt ? new Date(a.paidAt).getTime() : 0;
        const bt = b.paidAt ? new Date(b.paidAt).getTime() : 0;
        cmp = at - bt;
      } else if (sortKey === "amount") {
        cmp = Number(a.amount) - Number(b.amount);
      } else {
        cmp = a.status.localeCompare(b.status);
      }
      return asc ? cmp : -cmp;
    });
    return copy;
  }, [items, sortKey, asc]);

  const toggle = (key: SortKey) => {
    if (sortKey === key) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="rounded-2.5xl border border-dashed border-zinc-200 p-10 text-center">
        <p className="text-sm text-zinc-600">No contributions yet.</p>
        <p className="mt-1 text-xs text-zinc-500">Your payment history will appear here.</p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2.5xl border border-zinc-200 bg-white shadow-diffusion">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-zinc-100 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
            <Th>Group</Th>
            <Th>Round</Th>
            <SortableTh label="Date" active={sortKey === "date"} asc={asc} onClick={() => toggle("date")} />
            <SortableTh label="Amount" active={sortKey === "amount"} asc={asc} onClick={() => toggle("amount")} align="right" />
            <Th>Method</Th>
            <SortableTh label="Status" active={sortKey === "status"} asc={asc} onClick={() => toggle("status")} />
            <Th>Reference</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {sorted.map((c) => (
            <tr key={c.id} className="text-sm text-zinc-800">
              <td className="px-5 py-3">{c.round.group.name}</td>
              <td className="px-5 py-3 tabular font-mono text-xs text-zinc-600">
                #{String(c.round.roundNumber).padStart(2, "0")}
              </td>
              <td className="px-5 py-3 tabular font-mono text-xs text-zinc-600">
                {c.paidAt
                  ? new Date(c.paidAt).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "2-digit",
                    })
                  : "—"}
              </td>
              <td className="px-5 py-3 text-right tabular font-mono">
                {Number(c.amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}{" "}
                <span className="text-[10px] uppercase tracking-widest text-zinc-400">
                  {c.currency}
                </span>
              </td>
              <td className="px-5 py-3 text-xs text-zinc-600">
                {METHOD_LABEL[c.paymentMethod]}
              </td>
              <td className="px-5 py-3">
                <StatusTag status={c.status} />
              </td>
              <td className="px-5 py-3 tabular font-mono text-[11px] uppercase tracking-wide text-zinc-500">
                {c.transactionRef ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children, align = "left" }: { children: React.ReactNode; align?: "left" | "right" }) {
  return (
    <th className={cn("px-5 py-3 font-normal", align === "right" && "text-right")}>{children}</th>
  );
}

function SortableTh({
  label,
  active,
  asc,
  onClick,
  align = "left",
}: {
  label: string;
  active: boolean;
  asc: boolean;
  onClick: () => void;
  align?: "left" | "right";
}) {
  return (
    <th
      className={cn(
        "px-5 py-3 font-normal transition-colors hover:text-zinc-800",
        align === "right" && "text-right",
      )}
    >
      <button type="button" onClick={onClick} className={cn("inline-flex items-center gap-1", active && "text-zinc-900")}>
        {label}
        {active && (asc ? <CaretUp size={10} weight="bold" /> : <CaretDown size={10} weight="bold" />)}
      </button>
    </th>
  );
}

function StatusTag({ status }: { status: ContributionHistoryEntry["status"] }) {
  const config = {
    confirmed: "bg-emerald-50 text-emerald-700 border-emerald-100",
    cured: "bg-teal-50 text-teal-700 border-teal-100",
    paid_out: "bg-emerald-50 text-emerald-700 border-emerald-100",
    pending: "bg-amber-50 text-amber-800 border-amber-100",
    missed: "bg-rose-50 text-rose-700 border-rose-100",
    failed: "bg-rose-50 text-rose-700 border-rose-100",
  }[status];
  return (
    <span
      className={cn(
        "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        config,
      )}
    >
      {status}
    </span>
  );
}
