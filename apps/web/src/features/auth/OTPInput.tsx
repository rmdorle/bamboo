import { ClipboardEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
}

const LENGTH = 6;
const COUNTDOWN_SECONDS = 5 * 60;

export function OTPInput({ value, onChange, onComplete, disabled }: Props) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const t = setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [secondsLeft]);

  useEffect(() => {
    inputsRef.current[0]?.focus();
  }, []);

  const digits = value.padEnd(LENGTH, " ").slice(0, LENGTH).split("");

  const setDigit = (index: number, digit: string) => {
    const sanitized = digit.replace(/\D/g, "").slice(-1);
    const next = digits.slice();
    next[index] = sanitized || " ";
    const joined = next.join("").trimEnd();
    onChange(joined);
    if (sanitized && index < LENGTH - 1) inputsRef.current[index + 1]?.focus();
    if (joined.length === LENGTH && onComplete) onComplete(joined);
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (digits[index] !== " ") {
        const next = digits.slice();
        next[index] = " ";
        onChange(next.join("").trimEnd());
      } else if (index > 0) {
        inputsRef.current[index - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, LENGTH);
    if (!pasted.length) return;
    onChange(pasted);
    const focusIndex = Math.min(pasted.length, LENGTH - 1);
    inputsRef.current[focusIndex]?.focus();
    if (pasted.length === LENGTH && onComplete) onComplete(pasted);
  };

  const mm = Math.floor(secondsLeft / 60);
  const ss = (secondsLeft % 60).toString().padStart(2, "0");
  const expired = secondsLeft <= 0;

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-zinc-800">Verification code</label>
      <div className="grid grid-cols-6 gap-2">
        {digits.map((d, i) => (
          <input
            key={i}
            ref={(el) => {
              inputsRef.current[i] = el;
            }}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={1}
            value={d.trim()}
            onChange={(e) => setDigit(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onPaste={handlePaste}
            disabled={disabled || expired}
            className={cn(
              "tabular aspect-square w-full rounded-xl border bg-white text-center text-2xl font-semibold text-zinc-900 transition-all duration-200",
              "focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)]",
              expired ? "border-rose-200 bg-rose-50/40" : "border-zinc-200",
              "disabled:bg-zinc-50 disabled:text-zinc-400",
            )}
          />
        ))}
      </div>
      <p
        className={cn(
          "text-xs tabular",
          expired ? "text-rose-600" : "text-zinc-500",
        )}
      >
        {expired ? "Code expired — request a new one" : `Expires in ${mm}:${ss}`}
      </p>
    </div>
  );
}
