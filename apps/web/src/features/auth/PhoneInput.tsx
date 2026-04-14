import { ChangeEvent } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}

const COUNTRY_CODE = "+231";

export function PhoneInput({ value, onChange, disabled, autoFocus }: Props) {
  const localPart = value.startsWith(COUNTRY_CODE) ? value.slice(COUNTRY_CODE.length) : value;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const digits = e.target.value.replace(/\D/g, "").slice(0, 12);
    onChange(COUNTRY_CODE + digits);
  };

  const touched = value.length > COUNTRY_CODE.length;
  const isValid = /^\+[1-9]\d{7,14}$/.test(value);
  const showError = touched && !isValid;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="phone" className="text-sm font-medium text-zinc-800">
        Phone number
      </label>
      <div className="flex items-stretch gap-2">
        <span className="flex items-center rounded-xl border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm tabular text-zinc-700">
          {COUNTRY_CODE}
        </span>
        <input
          id="phone"
          type="tel"
          inputMode="numeric"
          pattern="[0-9]*"
          placeholder="77 042 8193"
          value={localPart}
          onChange={handleChange}
          disabled={disabled}
          autoFocus={autoFocus}
          className="tabular flex-1 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-base text-zinc-900 placeholder:text-zinc-400 transition-all duration-200 focus:border-accent focus:shadow-[0_0_0_4px_rgba(4,120,87,0.08)] disabled:bg-zinc-50 disabled:text-zinc-400"
        />
      </div>
      <p
        className={
          "min-h-[1rem] text-xs transition-colors " +
          (showError ? "text-rose-600" : "text-zinc-500")
        }
      >
        {showError ? "Enter a valid E.164 phone number" : "We'll send a 6-digit code to this number"}
      </p>
    </div>
  );
}
