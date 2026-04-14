import { FormEvent, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, CurrencyDollar } from "@phosphor-icons/react";
import { createGroup, CreateGroupPayload } from "./api";
import type { Currency, Frequency, GroupWithMembers } from "./types";
import { cn } from "../../lib/cn";

interface Props {
  onCreated?: (group: GroupWithMembers) => void;
}

const FREQUENCIES: Array<{ value: Frequency; label: string; hint: string }> = [
  { value: "weekly", label: "Weekly", hint: "every 7 days" },
  { value: "biweekly", label: "Bi-weekly", hint: "every 14 days" },
  { value: "monthly", label: "Monthly", hint: "every 30 days" },
];

export function CreateGroupForm({ onCreated }: Props) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("25");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [maxMembers, setMaxMembers] = useState(10);

  const mutation = useMutation({
    mutationFn: (payload: CreateGroupPayload) => createGroup(payload),
    onSuccess: (group) => onCreated?.(group),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate({
      name: name.trim(),
      contributionAmount: Number(amount),
      currency,
      frequency,
      maxMembers,
    });
  };

  const valid = name.trim().length >= 2 && Number(amount) > 0;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <label htmlFor="name" className="text-sm font-medium text-zinc-800">
          Group name
        </label>
        <input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Sinkor Market Circle"
          className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-base text-zinc-900 placeholder:text-zinc-400 transition-all focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
        />
        <p className="text-xs text-zinc-500">Choose something your members will recognize.</p>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[1.3fr_1fr]">
        <div className="flex flex-col gap-2">
          <label htmlFor="amount" className="text-sm font-medium text-zinc-800">
            Contribution per round
          </label>
          <div className="flex items-stretch gap-2">
            <div className="relative flex-1">
              <CurrencyDollar
                size={16}
                weight="regular"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
              />
              <input
                id="amount"
                type="number"
                min="1"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="tabular w-full rounded-xl border border-zinc-200 bg-white py-3 pl-9 pr-3 text-base text-zinc-900 transition-all focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
              />
            </div>
            <div className="flex rounded-xl border border-zinc-200 bg-zinc-50 p-1">
              {(["USD", "LRD"] as Currency[]).map((c) => (
                <button
                  type="button"
                  key={c}
                  onClick={() => setCurrency(c)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-semibold tracking-wide transition-all",
                    currency === c
                      ? "bg-white text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                      : "text-zinc-500 hover:text-zinc-800",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="max" className="text-sm font-medium text-zinc-800">
            Members: <span className="tabular text-zinc-900">{maxMembers}</span>
          </label>
          <input
            id="max"
            type="range"
            min={2}
            max={20}
            value={maxMembers}
            onChange={(e) => setMaxMembers(Number(e.target.value))}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-zinc-200 accent-accent"
          />
          <div className="flex justify-between text-[10px] font-mono uppercase tracking-widest text-zinc-400">
            <span>2</span>
            <span>20</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-zinc-800">Frequency</span>
        <div className="grid grid-cols-3 gap-2">
          {FREQUENCIES.map((f) => {
            const active = frequency === f.value;
            return (
              <button
                type="button"
                key={f.value}
                onClick={() => setFrequency(f.value)}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-xl border px-4 py-3 text-left transition-all",
                  active
                    ? "border-accent bg-accent/5 shadow-[0_0_0_4px_rgba(4,120,87,0.06)]"
                    : "border-zinc-200 bg-white hover:border-zinc-300",
                )}
              >
                <span className={cn("text-sm font-medium", active ? "text-accent" : "text-zinc-900")}>
                  {f.label}
                </span>
                <span className="text-[11px] text-zinc-500">{f.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <motion.button
        type="submit"
        layout
        disabled={!valid || mutation.isPending}
        whileTap={{ scale: 0.98 }}
        className="group mt-2 flex items-center justify-center gap-2 self-start rounded-xl bg-accent px-5 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
      >
        {mutation.isPending ? "Creating…" : "Create group"}
        <ArrowRight size={16} weight="bold" className="transition-transform group-hover:translate-x-0.5" />
      </motion.button>

      {mutation.isError && (
        <motion.p
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700"
        >
          {extractApiError(mutation.error) ?? (mutation.error as Error).message}
        </motion.p>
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
