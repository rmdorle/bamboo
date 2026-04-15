import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { PaperPlaneTilt, WarningOctagon } from "@phosphor-icons/react";
import { getMissedPayments, resendMissedReminder } from "./missedApi";
import { cn } from "../../lib/cn";

interface Props {
  groupId: string;
}

const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

export function MissedPaymentsSection({ groupId }: Props) {
  const query = useQuery({
    queryKey: ["missed", groupId],
    queryFn: () => getMissedPayments(groupId),
    refetchInterval: 30_000,
  });

  const items = query.data ?? [];

  return (
    <section>
      <header className="mb-3 flex items-center justify-between border-b border-rose-200 pb-2">
        <div className="flex items-center gap-2">
          <WarningOctagon size={16} weight="regular" className="text-rose-600" />
          <h3 className="text-sm font-medium text-zinc-900">Missed payments</h3>
        </div>
        <span className="tabular font-mono text-[11px] text-zinc-500">
          {query.isLoading ? "…" : items.length}
        </span>
      </header>

      {query.isLoading ? (
        <div className="h-16 animate-pulse rounded-xl bg-zinc-100" />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600">
          No missed payments right now.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100">
          <AnimatePresence initial={false}>
            {items.map((m, i) => (
              <MissedRow key={m.member.userId + m.round.id} item={m} index={i} groupId={groupId} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}

function MissedRow({
  item,
  index,
  groupId,
}: {
  item: import("./missedApi").MissedPayment;
  index: number;
  groupId: string;
}) {
  const qc = useQueryClient();
  const encodedId = `missed:${item.round.id}:${item.member.userId}`;
  const resend = useMutation({
    mutationFn: () => resendMissedReminder(encodedId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["missed", groupId] });
      qc.invalidateQueries({ queryKey: ["admin-dashboard", groupId] });
    },
  });

  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 6 }}
      transition={{ ...SPRING, delay: index * 0.02 }}
      className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 font-mono text-[10px] uppercase tracking-widest text-rose-700">
          {(item.member.displayName ?? item.member.phoneNumber)
            .replace(/\+/g, "")
            .slice(0, 2)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-zinc-900">
            {item.member.displayName ?? "Unnamed member"}
          </p>
          <p className="tabular font-mono text-[11px] text-zinc-500">
            {item.member.phoneNumber} · Round {item.round.roundNumber}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3 sm:gap-4">
        <div className="text-right">
          <p
            className={cn(
              "tabular font-mono text-sm font-medium",
              item.round.daysOverdue >= 7 ? "text-rose-700" : "text-amber-700",
            )}
          >
            {item.round.daysOverdue} day{item.round.daysOverdue === 1 ? "" : "s"} overdue
          </p>
          <p className="tabular font-mono text-[10px] text-zinc-500">
            due {new Date(item.round.dueDate).toLocaleDateString(undefined, { month: "short", day: "2-digit" })}
          </p>
        </div>
        <button
          type="button"
          disabled={resend.isPending}
          onClick={() => resend.mutate()}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 transition-all hover:border-zinc-300 hover:text-zinc-900 active:-translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <PaperPlaneTilt size={12} weight="regular" />
          {resend.isPending ? "Sending…" : resend.isSuccess ? "Sent" : "Send reminder"}
        </button>
      </div>
    </motion.li>
  );
}
