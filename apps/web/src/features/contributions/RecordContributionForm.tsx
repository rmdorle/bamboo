import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, CurrencyDollar } from "@phosphor-icons/react";
import { recordContribution, RecordContributionPayload } from "./api";
import type { PaymentMethod, RoundStatus } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  status: RoundStatus;
}

const METHODS: Array<{ value: PaymentMethod; label: string; hint: string }> = [
  { value: "orange", label: "Orange Money", hint: "MTN wallet" },
  { value: "lonestar", label: "Lonestar Cell", hint: "Orange MoMo alt." },
  { value: "cash", label: "Cash", hint: "Admin confirms" },
];

export function RecordContributionForm({ status }: Props) {
  const eligibleMembers = useMemo(() => {
    // Members who haven't paid yet (missing) or who have only pending contributions.
    const missingIds = status.missing.map((m) => m.member.userId);
    const pendingIds = status.pending.map((p) => p.contributorId);
    return [
      ...status.missing.map((m) => ({
        userId: m.member.userId,
        label: m.member.user.displayName ?? m.member.user.phoneNumber,
        phone: m.member.user.phoneNumber,
        state: "missing" as const,
      })),
      ...status.pending.map((p) => ({
        userId: p.contributorId,
        label:
          p.contributor?.displayName ??
          p.contributor?.phoneNumber ??
          "Unknown contributor",
        phone: p.contributor?.phoneNumber ?? "",
        state: "pending" as const,
      })),
    ].filter(
      (m, i, arr) => arr.findIndex((x) => x.userId === m.userId) === i,
    );
  }, [status]);

  const [contributorId, setContributorId] = useState(
    eligibleMembers[0]?.userId ?? "",
  );
  const [amount, setAmount] = useState(status.group.contributionAmount);
  const [method, setMethod] = useState<PaymentMethod>("orange");
  const [txRef, setTxRef] = useState("");

  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (payload: RecordContributionPayload) => recordContribution(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["round", status.group.id, status.round.id] });
      qc.invalidateQueries({ queryKey: ["group", status.group.id] });
      setTxRef("");
    },
  });

  const isMobileMoney = method === "orange" || method === "lonestar";
  const valid =
    contributorId &&
    Number(amount) > 0 &&
    (!isMobileMoney || txRef.trim().length > 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    mutation.mutate({
      roundId: status.round.id,
      contributorId,
      amount: Number(amount),
      currency: status.group.currency,
      paymentMethod: method,
      transactionRef: isMobileMoney ? txRef.trim() : undefined,
    });
  };

  if (eligibleMembers.length === 0) {
    return (
      <p className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-800">
        Every member has a confirmed contribution for this round.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <label htmlFor="contributor" className="text-sm font-medium text-zinc-800">
          Contributor
        </label>
        <select
          id="contributor"
          value={contributorId}
          onChange={(e) => setContributorId(e.target.value)}
          className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-900 transition-all focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
        >
          {eligibleMembers.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.label} {m.phone && `— ${m.phone}`} {m.state === "pending" && "(pending)"}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_1.3fr]">
        <div className="flex flex-col gap-2">
          <label htmlFor="amount" className="text-sm font-medium text-zinc-800">
            Amount ({status.group.currency})
          </label>
          <div className="relative">
            <CurrencyDollar
              size={16}
              weight="regular"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
            />
            <input
              id="amount"
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular w-full rounded-xl border border-zinc-200 bg-white py-3 pl-9 pr-3 text-sm text-zinc-900 transition-all focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
            />
          </div>
          <p className="text-xs text-zinc-500">
            Expected: {status.group.contributionAmount} {status.group.currency}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Payment method</span>
          <div className="grid grid-cols-3 gap-2">
            {METHODS.map((m) => {
              const active = method === m.value;
              return (
                <button
                  type="button"
                  key={m.value}
                  onClick={() => setMethod(m.value)}
                  className={cn(
                    "flex flex-col items-start gap-0.5 rounded-xl border px-3 py-2.5 text-left transition-all",
                    active
                      ? "border-accent bg-accent/5 shadow-[0_0_0_4px_rgba(4,120,87,0.06)]"
                      : "border-zinc-200 bg-white hover:border-zinc-300",
                  )}
                >
                  <span className={cn("text-xs font-medium", active ? "text-accent" : "text-zinc-900")}>
                    {m.label}
                  </span>
                  <span className="text-[10px] text-zinc-500">{m.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {isMobileMoney && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="ref" className="text-sm font-medium text-zinc-800">
            Transaction reference
          </label>
          <input
            id="ref"
            value={txRef}
            onChange={(e) => setTxRef(e.target.value)}
            placeholder="e.g. MP240419.1142.B8273"
            className="tabular font-mono w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm uppercase tracking-wide text-zinc-900 placeholder:text-zinc-400 placeholder:normal-case placeholder:tracking-normal focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
          />
          <p className="text-xs text-zinc-500">
            The reference from the {method === "orange" ? "Orange Money" : "Lonestar Cell"} SMS receipt.
          </p>
        </motion.div>
      )}

      <motion.button
        type="submit"
        layout
        whileTap={{ scale: 0.98 }}
        disabled={!valid || mutation.isPending}
        className="group flex items-center justify-center gap-2 self-start rounded-xl bg-accent px-5 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
      >
        {mutation.isPending ? "Recording…" : "Record contribution"}
        <ArrowRight size={16} weight="bold" className="transition-transform group-hover:translate-x-0.5" />
      </motion.button>

      {mutation.isError && (
        <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
          {extractApiError(mutation.error) ?? (mutation.error as Error).message}
        </p>
      )}
    </form>
  );
}

function extractApiError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
