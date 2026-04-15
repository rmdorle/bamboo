import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle, Circle, Clock, WarningCircle } from "@phosphor-icons/react";
import type { Contribution, PaymentMethod, RoundStatus } from "./types";
import { ConfirmButton } from "./ConfirmButton";
import { cn } from "../../lib/cn";

interface Props {
  status: RoundStatus;
  isAdmin: boolean;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  orange: "Orange Money",
  lonestar: "Lonestar Cell",
  cash: "Cash",
};

const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

export function ContributionList({ status, isAdmin }: Props) {
  const groupId = status.group.id;
  const roundId = status.round.id;

  return (
    <div className="flex flex-col gap-10">
      <Section
        title="Confirmed"
        count={status.confirmed.length}
        tint="emerald"
        icon={<CheckCircle size={16} weight="fill" className="text-emerald-600" />}
      >
        {status.confirmed.length === 0 ? (
          <Empty text="No confirmed contributions yet." />
        ) : (
          <ul className="divide-y divide-zinc-100">
            <AnimatePresence initial={false}>
              {status.confirmed.map((c, i) => (
                <ContributionRow key={c.id} c={c} index={i} />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </Section>

      <Section
        title="Pending"
        count={status.pending.length}
        tint="amber"
        icon={<Clock size={16} weight="regular" className="text-amber-600" />}
      >
        {status.pending.length === 0 ? (
          <Empty text="Nothing awaiting confirmation." />
        ) : (
          <ul className="divide-y divide-zinc-100">
            <AnimatePresence initial={false}>
              {status.pending.map((c, i) => (
                <ContributionRow
                  key={c.id}
                  c={c}
                  index={i}
                  action={
                    isAdmin ? (
                      <ConfirmButton contributionId={c.id} groupId={groupId} roundId={roundId} />
                    ) : undefined
                  }
                />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </Section>

      <Section
        title="Missing"
        count={status.missing.length}
        tint="rose"
        icon={<WarningCircle size={16} weight="regular" className="text-rose-600" />}
      >
        {status.missing.length === 0 ? (
          <Empty text="Everyone is accounted for." />
        ) : (
          <ul className="divide-y divide-zinc-100">
            {status.missing.map((m) => (
              <li key={m.member.userId} className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <Circle size={14} weight="regular" className="text-rose-400" />
                  <div>
                    <p className="text-sm font-medium text-zinc-900">
                      {m.member.user.displayName ?? "Unnamed member"}
                    </p>
                    <p className="tabular font-mono text-[11px] text-zinc-500">
                      {m.member.user.phoneNumber}
                    </p>
                  </div>
                </div>
                <span className="tabular font-mono text-xs text-zinc-500">
                  expects {m.expectedAmount} {status.group.currency}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Section({
  title,
  count,
  tint,
  icon,
  children,
}: {
  title: string;
  count: number;
  tint: "emerald" | "amber" | "rose";
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const borderTint =
    tint === "emerald"
      ? "border-emerald-200"
      : tint === "amber"
        ? "border-amber-200"
        : "border-rose-200";
  return (
    <section>
      <header className={cn("mb-3 flex items-center justify-between border-b pb-2", borderTint)}>
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-medium text-zinc-900">{title}</h3>
        </div>
        <span className="tabular font-mono text-[11px] text-zinc-500">
          {count}
        </span>
      </header>
      {children}
    </section>
  );
}

function ContributionRow({
  c,
  index,
  action,
}: {
  c: Contribution;
  index: number;
  action?: React.ReactNode;
}) {
  return (
    <motion.li
      layout
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 6 }}
      transition={{ ...SPRING, delay: index * 0.02 }}
      className="flex items-center justify-between gap-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
          {(c.contributor?.displayName ?? c.contributor?.phoneNumber ?? "?")
            .replace(/\+/g, "")
            .slice(0, 2)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-zinc-900">
            {c.contributor?.displayName ?? c.contributor?.phoneNumber ?? "Unknown"}
          </p>
          <p className="tabular font-mono text-[11px] text-zinc-500">
            {METHOD_LABEL[c.paymentMethod]}
            {c.transactionRef ? ` · ${c.transactionRef}` : ""}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="text-right">
          <p className="tabular font-mono text-sm font-medium text-zinc-900">
            {Number(c.amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}{" "}
            <span className="text-[10px] uppercase tracking-widest text-zinc-400">
              {c.currency}
            </span>
          </p>
          <p className="tabular font-mono text-[10px] text-zinc-400">
            {c.paidAt ? new Date(c.paidAt).toLocaleDateString() : "Not paid"}
          </p>
        </div>
        {action}
      </div>
    </motion.li>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <p className="py-3 text-xs text-zinc-500">{text}</p>
  );
}
