import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, CaretLeft, ShieldCheck } from "@phosphor-icons/react";
import { PhoneInput } from "./PhoneInput";
import { OTPInput } from "./OTPInput";
import { useAuth } from "./useAuth";

type Step = "phone" | "otp";

const SPRING = { type: "spring" as const, stiffness: 100, damping: 20 };

export function LoginPage() {
  const { sendOTP, verifyOTP } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("phone");
  const [phoneNumber, setPhoneNumber] = useState("+231");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const phoneValid = /^\+[1-9]\d{7,14}$/.test(phoneNumber);

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!phoneValid) return;
    setError(null);
    setSubmitting(true);
    try {
      await sendOTP(phoneNumber);
      setStep("otp");
    } catch (err: unknown) {
      setError(extractError(err) ?? "Failed to send OTP");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (finalCode?: string) => {
    const toVerify = finalCode ?? code;
    if (toVerify.length !== 6) return;
    setError(null);
    setSubmitting(true);
    try {
      await verifyOTP(phoneNumber, toVerify);
      navigate("/dashboard", { replace: true });
    } catch (err: unknown) {
      setError(extractError(err) ?? "Verification failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-[100dvh] grid-cols-1 lg:grid-cols-[1fr_1.2fr]">
      {/* Asymmetric left panel — Bamboo story */}
      <aside className="hidden flex-col justify-between border-r border-zinc-200 bg-white px-10 py-12 lg:flex">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-xl bg-accent" />
          <span className="font-mono text-sm tracking-tight text-zinc-900">Bamboo</span>
        </div>
        <div className="max-w-md">
          <h2 className="text-4xl font-semibold tracking-tighter leading-none text-zinc-900">
            Save with your circle.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-zinc-600 max-w-[52ch]">
            Modern susu groups for Monrovia and beyond — rotating contributions, transparent rounds,
            mobile-money-first. Built for how Liberians already save.
          </p>
          <div className="mt-10 flex items-center gap-2 text-xs text-zinc-500">
            <ShieldCheck size={16} weight="regular" />
            <span>End-to-end auditable ledger. No passwords, ever.</span>
          </div>
        </div>
        <p className="text-xs text-zinc-400">
          MTN Orange Money · Lonestar Cell · USD + LRD
        </p>
      </aside>

      {/* Right panel — auth flow */}
      <main className="flex items-center px-6 py-10 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <div className="h-7 w-7 rounded-lg bg-accent" />
            <span className="font-mono text-sm text-zinc-900">Bamboo</span>
          </div>

          <AnimatePresence mode="wait">
            {step === "phone" ? (
              <motion.form
                key="phone"
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={SPRING}
                onSubmit={handleSendOtp}
                className="flex flex-col gap-6"
              >
                <header>
                  <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">
                    Sign in
                  </h1>
                  <p className="mt-2 text-sm text-zinc-600">
                    Enter your phone — we'll send you a 6-digit code.
                  </p>
                </header>

                <PhoneInput
                  value={phoneNumber}
                  onChange={setPhoneNumber}
                  disabled={submitting}
                  autoFocus
                />

                <motion.button
                  type="submit"
                  layout
                  disabled={!phoneValid || submitting}
                  whileTap={{ scale: 0.98 }}
                  className="group flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all duration-200 hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
                >
                  {submitting ? "Sending…" : "Send code"}
                  <ArrowRight size={16} weight="bold" className="transition-transform duration-200 group-hover:translate-x-0.5" />
                </motion.button>
              </motion.form>
            ) : (
              <motion.div
                key="otp"
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={SPRING}
                className="flex flex-col gap-6"
              >
                <header>
                  <button
                    type="button"
                    onClick={() => {
                      setStep("phone");
                      setCode("");
                      setError(null);
                    }}
                    className="mb-4 inline-flex items-center gap-1 text-xs text-zinc-500 transition-colors hover:text-zinc-800"
                  >
                    <CaretLeft size={14} weight="bold" />
                    Change number
                  </button>
                  <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">
                    Verify
                  </h1>
                  <p className="mt-2 text-sm text-zinc-600 tabular">
                    We sent a code to{" "}
                    <span className="font-medium text-zinc-900">{phoneNumber}</span>
                  </p>
                </header>

                <OTPInput
                  value={code}
                  onChange={setCode}
                  onComplete={(c) => handleVerify(c)}
                  disabled={submitting}
                />

                <motion.button
                  type="button"
                  layout
                  onClick={() => handleVerify()}
                  disabled={code.length !== 6 || submitting}
                  whileTap={{ scale: 0.98 }}
                  className="flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)] transition-all duration-200 hover:bg-accent-muted active:-translate-y-[1px] disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:shadow-none"
                >
                  {submitting ? "Verifying…" : "Verify and continue"}
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <motion.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 rounded-lg border border-rose-100 bg-rose-50/60 px-3 py-2 text-xs text-rose-700"
            >
              {error}
            </motion.p>
          )}
        </div>
      </main>
    </div>
  );
}

function extractError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
