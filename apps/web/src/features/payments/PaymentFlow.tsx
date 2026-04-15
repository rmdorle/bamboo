import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle,
  DeviceMobile,
  WarningCircle,
  XCircle,
  PencilSimple,
} from "@phosphor-icons/react";
import type { RoundStatus } from "../contributions/types";
import { PaymentMethodSelector, MobileMoneyProvider } from "./PaymentMethodSelector";
import { RecordContributionForm } from "../contributions/RecordContributionForm";
import {
  InitiateResponse,
  PaymentProvider,
  getPaymentStatus,
  initiatePayment,
  isProviderUnavailable,
} from "./api";
import { cn } from "../../lib/cn";

const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 2 * 60 * 1000;
const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

type Step =
  | { kind: "select" }
  | { kind: "waiting"; provider: PaymentProvider; transactionRef: string; startedAt: number }
  | { kind: "confirmed"; provider: PaymentProvider; transactionRef: string }
  | { kind: "failed"; provider: PaymentProvider; transactionRef: string | null; message: string }
  | { kind: "timeout"; provider: PaymentProvider; transactionRef: string }
  | { kind: "manual"; banner: string | null };

interface Props {
  status: RoundStatus;
  preferredProvider: MobileMoneyProvider;
  onDone?: () => void;
}

export function PaymentFlow({ status, preferredProvider, onDone }: Props) {
  const defaultProvider: PaymentProvider =
    preferredProvider === "lonestar" ? "lonestar" : "orange";
  const [provider, setProvider] = useState<PaymentProvider>(defaultProvider);
  const [amount, setAmount] = useState(status.group.contributionAmount);
  const [step, setStep] = useState<Step>({ kind: "select" });

  const qc = useQueryClient();

  const initiate = useMutation({
    mutationFn: () =>
      initiatePayment({
        roundId: status.round.id,
        paymentMethod: provider,
        amount: Number(amount),
      }),
    onSuccess: (data: InitiateResponse) => {
      if (data.status === "confirmed" && data.transactionRef) {
        qc.invalidateQueries({ queryKey: ["round", status.group.id, status.round.id] });
        qc.invalidateQueries({ queryKey: ["member-dashboard"] });
        setStep({ kind: "confirmed", provider, transactionRef: data.transactionRef });
        return;
      }
      if (data.status === "failed") {
        setStep({
          kind: "failed",
          provider,
          transactionRef: data.transactionRef,
          message: "The provider rejected this payment.",
        });
        return;
      }
      if (data.transactionRef) {
        setStep({
          kind: "waiting",
          provider,
          transactionRef: data.transactionRef,
          startedAt: Date.now(),
        });
      }
    },
    onError: (err: unknown) => {
      if (isProviderUnavailable(err)) {
        setStep({
          kind: "manual",
          banner:
            "Automatic payment is unavailable right now — enter your reference number manually.",
        });
        return;
      }
      setStep({
        kind: "failed",
        provider,
        transactionRef: null,
        message: extractApiError(err) ?? (err as Error).message ?? "Payment failed",
      });
    },
  });

  // Polling effect — runs only while in "waiting" state.
  useEffect(() => {
    if (step.kind !== "waiting") return;

    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;

      const elapsed = Date.now() - step.startedAt;
      if (elapsed > POLL_TIMEOUT_MS) {
        setStep({ kind: "timeout", provider: step.provider, transactionRef: step.transactionRef });
        return;
      }

      try {
        const res = await getPaymentStatus(step.transactionRef, step.provider);
        if (cancelled) return;
        if (res.status === "confirmed") {
          qc.invalidateQueries({ queryKey: ["round", status.group.id, status.round.id] });
          qc.invalidateQueries({ queryKey: ["member-dashboard"] });
          setStep({
            kind: "confirmed",
            provider: step.provider,
            transactionRef: step.transactionRef,
          });
        } else if (res.status === "failed") {
          setStep({
            kind: "failed",
            provider: step.provider,
            transactionRef: step.transactionRef,
            message: res.providerMessage ?? "Payment was not completed.",
          });
        }
      } catch {
        // swallow polling errors, keep trying until timeout
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [step, status.group.id, status.round.id, qc]);

  return (
    <div className="flex flex-col gap-6">
      <AnimatePresence mode="wait">
        {step.kind === "select" && (
          <motion.div
            key="select"
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={SPRING}
            className="flex flex-col gap-5"
          >
            <div className="flex flex-col gap-2">
              <label htmlFor="amount" className="text-sm font-medium text-zinc-800">
                Amount ({status.group.currency})
              </label>
              <input
                id="amount"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="tabular w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-900 transition-all focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]"
              />
              <p className="text-xs text-zinc-500">
                Expected: {status.group.contributionAmount} {status.group.currency}
              </p>
            </div>

            <PaymentMethodSelector
              preferred={preferredProvider}
              value={provider}
              onChange={setProvider}
            />

            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={initiate.isPending || Number(amount) <= 0}
              onClick={() => initiate.mutate()}
              className="group flex items-center justify-center gap-2 self-start rounded-xl bg-accent px-5 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
            >
              {initiate.isPending ? "Contacting provider…" : "Pay"}
              <ArrowRight size={14} weight="bold" className="transition-transform group-hover:translate-x-0.5" />
            </motion.button>

            <button
              type="button"
              onClick={() => setStep({ kind: "manual", banner: null })}
              className="self-start text-xs text-zinc-500 underline-offset-2 transition-colors hover:text-zinc-800 hover:underline"
            >
              Enter a reference number manually instead
            </button>
          </motion.div>
        )}

        {step.kind === "waiting" && (
          <WaitingPanel
            key="waiting"
            provider={step.provider}
            transactionRef={step.transactionRef}
            startedAt={step.startedAt}
          />
        )}

        {step.kind === "confirmed" && (
          <ResultPanel
            key="confirmed"
            tint="emerald"
            icon={<CheckCircle size={24} weight="fill" className="text-emerald-600" />}
            title="Payment confirmed"
            body={
              <>
                <p className="text-sm text-zinc-700">
                  Your contribution for round {status.round.roundNumber} is recorded.
                </p>
                <RefLine transactionRef={step.transactionRef} />
              </>
            }
            primary={
              <button
                type="button"
                onClick={onDone}
                className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px]"
              >
                Done
              </button>
            }
          />
        )}

        {step.kind === "failed" && (
          <ResultPanel
            key="failed"
            tint="rose"
            icon={<XCircle size={24} weight="fill" className="text-rose-600" />}
            title="Payment failed"
            body={
              <>
                <p className="text-sm text-zinc-700">{step.message}</p>
                {step.transactionRef && <RefLine transactionRef={step.transactionRef} />}
              </>
            }
            primary={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStep({ kind: "select" })}
                  className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px]"
                >
                  Try again
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStep({
                      kind: "manual",
                      banner: "Enter your reference number manually.",
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:border-zinc-300"
                >
                  <PencilSimple size={14} weight="regular" />
                  Enter reference manually
                </button>
              </div>
            }
          />
        )}

        {step.kind === "timeout" && (
          <ResultPanel
            key="timeout"
            tint="amber"
            icon={<WarningCircle size={24} weight="regular" className="text-amber-600" />}
            title="Taking longer than expected"
            body={
              <>
                <p className="text-sm text-zinc-700">
                  Check your phone for the{" "}
                  {step.provider === "orange" ? "Orange Money" : "Lonestar"} confirmation prompt,
                  then try again.
                </p>
                <RefLine transactionRef={step.transactionRef} />
              </>
            }
            primary={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStep({ kind: "select" })}
                  className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-accent-muted active:-translate-y-[1px]"
                >
                  Try again
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStep({
                      kind: "manual",
                      banner: "Enter your reference number manually.",
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-700 transition-all hover:border-zinc-300"
                >
                  <PencilSimple size={14} weight="regular" />
                  Enter reference manually
                </button>
              </div>
            }
          />
        )}

        {step.kind === "manual" && (
          <motion.div
            key="manual"
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={SPRING}
            className="flex flex-col gap-4"
          >
            {step.banner && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3">
                <WarningCircle
                  size={16}
                  weight="regular"
                  className="mt-0.5 shrink-0 text-amber-600"
                />
                <p className="text-xs leading-relaxed text-amber-900">{step.banner}</p>
              </div>
            )}
            <RecordContributionForm status={status} />
          </motion.div>
        )}
      </AnimatePresence>

      {initiate.isError && step.kind === "select" && (
        <p className="rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700">
          {extractApiError(initiate.error) ?? (initiate.error as Error).message}
        </p>
      )}
    </div>
  );
}

function WaitingPanel({
  provider,
  transactionRef,
  startedAt,
}: {
  provider: PaymentProvider;
  transactionRef: string;
  startedAt: number;
}) {
  const [secondsLeft, setSecondsLeft] = useState(
    Math.max(0, Math.round((POLL_TIMEOUT_MS - (Date.now() - startedAt)) / 1000)),
  );
  const startedRef = useRef(startedAt);

  useEffect(() => {
    startedRef.current = startedAt;
    const t = setInterval(() => {
      const elapsed = Date.now() - startedRef.current;
      setSecondsLeft(Math.max(0, Math.round((POLL_TIMEOUT_MS - elapsed) / 1000)));
    }, 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  const mm = Math.floor(secondsLeft / 60);
  const ss = (secondsLeft % 60).toString().padStart(2, "0");

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={SPRING}
      className="rounded-2.5xl border border-zinc-200 bg-white p-6 shadow-diffusion"
    >
      <div className="flex items-start gap-3">
        <motion.div
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-full bg-accent/10 text-accent"
        >
          <DeviceMobile size={18} weight="regular" />
        </motion.div>
        <div>
          <h3 className="text-base font-medium text-zinc-900">Check your phone</h3>
          <p className="mt-1 text-sm text-zinc-600">
            {provider === "orange"
              ? "Orange Money will send you an OTP to confirm the payment."
              : "Lonestar Cell will prompt you to confirm the transaction."}
          </p>
        </div>
      </div>
      <div className="mt-5 flex items-center justify-between border-t border-zinc-100 pt-4">
        <RefLine transactionRef={transactionRef} />
        <span className="tabular font-mono text-xs text-zinc-500">
          Timeout in {mm}:{ss}
        </span>
      </div>
    </motion.div>
  );
}

function ResultPanel({
  tint,
  icon,
  title,
  body,
  primary,
}: {
  tint: "emerald" | "rose" | "amber";
  icon: React.ReactNode;
  title: string;
  body: React.ReactNode;
  primary: React.ReactNode;
}) {
  const borderTint =
    tint === "emerald"
      ? "border-emerald-100"
      : tint === "rose"
        ? "border-rose-100"
        : "border-amber-100";
  const bgTint =
    tint === "emerald"
      ? "bg-emerald-50/40"
      : tint === "rose"
        ? "bg-rose-50/40"
        : "bg-amber-50/40";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={SPRING}
      className={cn("flex flex-col gap-4 rounded-2.5xl border p-6", borderTint, bgTint)}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5">{icon}</div>
        <div>
          <h3 className="text-base font-medium text-zinc-900">{title}</h3>
          <div className="mt-1 flex flex-col gap-1">{body}</div>
        </div>
      </div>
      <div className="mt-2">{primary}</div>
    </motion.div>
  );
}

function RefLine({ transactionRef }: { transactionRef: string }) {
  return (
    <p className="tabular font-mono text-[11px] uppercase tracking-wide text-zinc-500">
      Ref · {transactionRef}
    </p>
  );
}

function extractApiError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
