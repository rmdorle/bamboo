import { FormEvent, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { createGroup, CreateGroupPayload } from "./api";
import type { Currency, Frequency, GroupWithMembers } from "./types";

interface Props {
  onCreated?: (group: GroupWithMembers) => void;
}

type Visibility = "private" | "public";

const FREQUENCIES: Array<{ value: Frequency; label: string; hint: string }> = [
  { value: "weekly", label: "Weekly", hint: "every 7 days" },
  { value: "biweekly", label: "Bi-weekly", hint: "every 14 days" },
  { value: "monthly", label: "Monthly", hint: "every 30 days" },
];

const CIRCLE_TYPES: Array<{ value: string; label: string; hint: string }> = [
  { value: "business", label: "Business & Trading", hint: "Capital for small businesses and traders" },
  { value: "market-women", label: "Market Women", hint: "Classic market susu for daily traders" },
  { value: "family", label: "Family & Household", hint: "Pooled savings with relatives" },
  { value: "community", label: "Community & Neighborhood", hint: "Friends and neighbors saving together" },
  { value: "school-fees", label: "School Fees", hint: "Tuition, books, and supplies" },
  { value: "rent", label: "Rent & Housing", hint: "Rent advances or home improvements" },
  { value: "emergency", label: "Emergency Fund", hint: "Medical bills, repairs, hard times" },
  { value: "youth", label: "Youth Circle", hint: "Under-30 savers starting out" },
  { value: "investment", label: "Investment Club", hint: "Larger contributions, longer rounds" },
  { value: "other", label: "Other", hint: "Something else entirely" },
];

const LABEL: React.CSSProperties = {
  fontSize: 10,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--text-muted)",
  fontWeight: 600,
};

const INPUT: React.CSSProperties = {
  width: "100%",
  background: "var(--bg-surface-2)",
  border: "0.5px solid var(--border)",
  borderRadius: "var(--radius-sm)",
  padding: "12px 14px",
  color: "var(--text-primary)",
  fontSize: 14,
  outline: "none",
  fontFamily: "inherit",
};

function toLocalDatetimeDefault(hoursFromNow: number) {
  const d = new Date(Date.now() + hoursFromNow * 3600_000);
  d.setSeconds(0, 0);
  // produce YYYY-MM-DDTHH:mm in local time
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CreateGroupForm({ onCreated }: Props) {
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [name, setName] = useState("");
  const [circleType, setCircleType] = useState<string>(CIRCLE_TYPES[0]!.value);
  const [amount, setAmount] = useState("25");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [maxMembers, setMaxMembers] = useState(10);
  const [joinDeadline, setJoinDeadline] = useState<string>(toLocalDatetimeDefault(72));
  const [recurring, setRecurring] = useState(false);
  const [durationMonths, setDurationMonths] = useState(3);

  const mutation = useMutation({
    mutationFn: (payload: CreateGroupPayload) => createGroup(payload),
    onSuccess: (group) => onCreated?.(group),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const payload: CreateGroupPayload = {
      name: name.trim(),
      contributionAmount: Number(amount),
      currency,
      frequency,
      maxMembers,
      visibility,
      recurring,
      durationMonths: recurring ? durationMonths : undefined,
    };
    if (visibility === "public") {
      const selected = CIRCLE_TYPES.find((t) => t.value === circleType);
      payload.description = selected ? `${selected.label} — ${selected.hint}` : undefined;
      if (joinDeadline) payload.joinDeadline = new Date(joinDeadline).toISOString();
    }
    mutation.mutate(payload);
  };

  const valid =
    name.trim().length >= 2 &&
    Number(amount) > 0 &&
    (visibility === "private" || !!joinDeadline);

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <VisibilityTabs value={visibility} onChange={setVisibility} />

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <label htmlFor="name" style={LABEL}>
          Circle name
        </label>
        <input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Sinkor Market Circle"
          style={INPUT}
        />
        <p style={{ fontSize: 11, color: "var(--text-muted)" }}>
          Choose something your members will recognize.
        </p>
      </div>

      {visibility === "public" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="circle-type" style={LABEL}>
            Circle type
          </label>
          <div style={{ position: "relative" }}>
            <select
              id="circle-type"
              value={circleType}
              onChange={(e) => setCircleType(e.target.value)}
              style={{
                ...INPUT,
                appearance: "none",
                paddingRight: 36,
                cursor: "pointer",
                colorScheme: "dark",
              }}
            >
              {CIRCLE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <span
              aria-hidden
              style={{
                position: "absolute",
                right: 14,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-muted)",
                fontSize: 10,
                pointerEvents: "none",
              }}
            >
              ▼
            </span>
          </div>
          <p style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {CIRCLE_TYPES.find((t) => t.value === circleType)?.hint} · shown on the marketplace card
          </p>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1.3fr 1fr",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="amount" style={LABEL}>
            Contribution per round
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              id="amount"
              type="number"
              min="1"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              style={{ ...INPUT, flex: 1, fontVariantNumeric: "tabular-nums" }}
            />
            <div
              style={{
                display: "flex",
                background: "var(--bg-surface-2)",
                border: "0.5px solid var(--border)",
                borderRadius: "var(--radius-sm)",
                padding: 3,
              }}
            >
              {(["USD", "LRD"] as Currency[]).map((c) => (
                <button
                  type="button"
                  key={c}
                  onClick={() => setCurrency(c)}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 600,
                    background: currency === c ? "var(--bg-accent-muted)" : "transparent",
                    color: currency === c ? "var(--green)" : "var(--text-muted)",
                    letterSpacing: "0.04em",
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="max" style={LABEL}>
            Members:{" "}
            <span style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
              {maxMembers}
            </span>
          </label>
          <input
            id="max"
            type="range"
            min={2}
            max={20}
            value={maxMembers}
            onChange={(e) => setMaxMembers(Number(e.target.value))}
            style={{ accentColor: "var(--green)", width: "100%" }}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 10,
              color: "var(--text-muted)",
              fontFamily: "ui-monospace, monospace",
            }}
          >
            <span>2</span>
            <span>20</span>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={LABEL}>Frequency</span>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {FREQUENCIES.map((f) => {
            const active = frequency === f.value;
            return (
              <button
                type="button"
                key={f.value}
                onClick={() => setFrequency(f.value)}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 4,
                  padding: "12px 14px",
                  borderRadius: "var(--radius-sm)",
                  textAlign: "left",
                  background: active ? "var(--bg-accent-muted)" : "var(--bg-surface-2)",
                  border: `0.5px solid ${active ? "var(--green)" : "var(--border)"}`,
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: active ? "var(--green)" : "var(--text-primary)",
                  }}
                >
                  {f.label}
                </span>
                <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{f.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <RecurringField
        recurring={recurring}
        onToggle={setRecurring}
        durationMonths={durationMonths}
        onDurationChange={setDurationMonths}
      />

      {visibility === "public" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="deadline" style={LABEL}>
            Join deadline
          </label>
          <input
            id="deadline"
            type="datetime-local"
            value={joinDeadline}
            onChange={(e) => setJoinDeadline(e.target.value)}
            style={{ ...INPUT, colorScheme: "dark" }}
          />
          <p style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Members can join the marketplace listing until this time. After the deadline the circle
            locks and moves to setup.
          </p>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4 }}>
        <button
          type="submit"
          disabled={!valid || mutation.isPending}
          style={{
            background: valid ? "var(--green)" : "var(--bg-surface-2)",
            color: valid ? "var(--text-on-accent)" : "var(--text-muted)",
            padding: "12px 20px",
            borderRadius: "var(--radius-sm)",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            cursor: valid ? "pointer" : "not-allowed",
            opacity: mutation.isPending ? 0.6 : 1,
          }}
        >
          {mutation.isPending ? "Creating…" : `Create ${visibility} circle`}
        </button>
        {visibility === "public" && (
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Listed on the marketplace immediately.
          </span>
        )}
      </div>

      {mutation.isError && (
        <p
          style={{
            background: "rgba(226,75,74,0.08)",
            border: "0.5px solid rgba(226,75,74,0.35)",
            color: "var(--red)",
            padding: "10px 12px",
            borderRadius: 8,
            fontSize: 12,
          }}
        >
          {extractApiError(mutation.error) ?? (mutation.error as Error).message}
        </p>
      )}
    </form>
  );
}

function VisibilityTabs({
  value,
  onChange,
}: {
  value: Visibility;
  onChange: (v: Visibility) => void;
}) {
  const TABS: Array<{
    id: Visibility;
    title: string;
    subtitle: string;
    badge: string;
  }> = [
    {
      id: "private",
      title: "Private circle",
      subtitle: "Invite-only. You handpick every member.",
      badge: "Invite only",
    },
    {
      id: "public",
      title: "Public circle",
      subtitle: "Listed on the marketplace. Anyone can request a seat.",
      badge: "Marketplace",
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <span style={LABEL}>Visibility</span>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 8,
          background: "var(--bg-surface-2)",
          border: "0.5px solid var(--border)",
          borderRadius: "var(--radius-md)",
          padding: 6,
        }}
      >
        {TABS.map((t) => {
          const active = value === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onChange(t.id)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 4,
                padding: "12px 14px",
                borderRadius: 10,
                textAlign: "left",
                background: active ? "var(--bg-surface)" : "transparent",
                border: `0.5px solid ${active ? "var(--green)" : "transparent"}`,
                transition: "background 120ms ease, border-color 120ms ease",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  padding: "3px 8px",
                  borderRadius: 999,
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  background: active ? "var(--bg-accent-muted)" : "var(--bg-surface-2)",
                  color: active ? "var(--green)" : "var(--text-muted)",
                  border: active ? "none" : "0.5px solid var(--border)",
                }}
              >
                {t.badge}
              </span>
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  marginTop: 2,
                }}
              >
                {t.title}
              </span>
              <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.4 }}>
                {t.subtitle}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RecurringField({
  recurring,
  onToggle,
  durationMonths,
  onDurationChange,
}: {
  recurring: boolean;
  onToggle: (v: boolean) => void;
  durationMonths: number;
  onDurationChange: (n: number) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        padding: 16,
        background: "var(--bg-surface-2)",
        border: "0.5px solid var(--border)",
        borderRadius: "var(--radius-md)",
      }}
    >
      <label style={{ display: "flex", alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={recurring}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ accentColor: "var(--green)", marginTop: 3 }}
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
            Run as a continuous circle
          </span>
          <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.4 }}>
            Keep the circle rolling for multiple cycles. Members stay enrolled until the end of the
            chosen duration.
          </span>
        </div>
      </label>

      {recurring && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingLeft: 28 }}>
          <label htmlFor="duration-months" style={LABEL}>
            Duration:{" "}
            <span style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
              {durationMonths} {durationMonths === 1 ? "month" : "months"}
            </span>
          </label>
          <input
            id="duration-months"
            type="range"
            min={1}
            max={6}
            value={durationMonths}
            onChange={(e) => onDurationChange(Number(e.target.value))}
            style={{ accentColor: "var(--green)", width: "100%" }}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 10,
              color: "var(--text-muted)",
              fontFamily: "ui-monospace, monospace",
            }}
          >
            <span>1 mo</span>
            <span>6 mo</span>
          </div>
        </div>
      )}
    </div>
  );
}

function extractApiError(err: unknown): string | null {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    return r?.data?.error ?? null;
  }
  return null;
}
