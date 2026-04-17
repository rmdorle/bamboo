import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppLayout } from "../layouts/AppLayout";
import { getMemberDashboard } from "../features/dashboard/api";
import type { ContributionHistoryEntry } from "../features/dashboard/types";

const LABEL: React.CSSProperties = {
  fontSize: 10,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--text-muted)",
  fontWeight: 500,
};

const CARD: React.CSSProperties = {
  background: "var(--bg-surface)",
  border: "0.5px solid var(--border)",
  borderRadius: "var(--radius-md)",
};

type Filter = "all" | "confirmed" | "pending";

function formatAmount(amount: string, currency: string) {
  const n = Number(amount);
  const s = n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return currency === "USD" ? `$${s}` : `L$${s}`;
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function statusPill(status: string) {
  if (status === "confirmed" || status === "paid_out") {
    return { bg: "var(--bg-accent-muted)", fg: "var(--green)", label: status === "paid_out" ? "Paid out" : "Confirmed" };
  }
  return { bg: "rgba(239,159,39,0.12)", fg: "var(--amber)", label: "Pending" };
}

export function PaymentsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const query = useQuery({
    queryKey: ["member-dashboard"],
    queryFn: getMemberDashboard,
    refetchInterval: 30_000,
  });

  const history: ContributionHistoryEntry[] = query.data?.contributionHistory ?? [];
  const filtered = useMemo(() => {
    if (filter === "all") return history;
    if (filter === "confirmed") {
      return history.filter((h) => h.status === "confirmed" || h.status === "paid_out");
    }
    return history.filter((h) => h.status !== "confirmed" && h.status !== "paid_out");
  }, [history, filter]);

  const totals = useMemo(() => {
    const confirmedOnly = history.filter(
      (h) => h.status === "confirmed" || h.status === "paid_out",
    );
    const usd = confirmedOnly
      .filter((h) => h.currency === "USD")
      .reduce((a, h) => a + Number(h.amount), 0);
    const lrd = confirmedOnly
      .filter((h) => h.currency === "LRD")
      .reduce((a, h) => a + Number(h.amount), 0);
    return { count: confirmedOnly.length, usd, lrd };
  }, [history]);

  return (
    <AppLayout>
      <div>
        <div style={LABEL}>Payments</div>
        <div
          style={{
            fontSize: 22,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
            marginTop: 4,
          }}
        >
          Your contribution history
        </div>
        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6, maxWidth: 640 }}>
          Every payment you've sent to a Circle. Incoming payouts live in each group's page.
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        <Metric label="Confirmed payments" value={totals.count.toString()} />
        <Metric label="Total paid (USD)" value={`$${totals.usd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`} />
        <Metric label="Total paid (LRD)" value={`L$${totals.lrd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`} />
      </div>

      <div
        style={{
          display: "flex",
          gap: 4,
          padding: 4,
          background: "var(--bg-surface-2)",
          border: "0.5px solid var(--border)",
          borderRadius: 10,
          width: "fit-content",
        }}
      >
        {(["all", "confirmed", "pending"] as Filter[]).map((f) => {
          const active = filter === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              style={{
                padding: "6px 14px",
                borderRadius: 8,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                background: active ? "var(--bg-surface)" : "transparent",
                color: active ? "var(--green)" : "var(--text-muted)",
                border: active ? "0.5px solid rgba(0,194,122,0.4)" : "0.5px solid transparent",
              }}
            >
              {f}
            </button>
          );
        })}
      </div>

      <div style={{ ...CARD, overflow: "hidden" }}>
        {query.isLoading ? (
          <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 12 }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>
            No payments yet{filter !== "all" ? ` (${filter})` : ""}.
          </div>
        ) : (
          filtered.map((entry, i) => (
            <PaymentRow key={entry.id} entry={entry} isLast={i === filtered.length - 1} />
          ))
        )}
      </div>
    </AppLayout>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ ...CARD, padding: 16 }}>
      <div style={LABEL}>{label}</div>
      <div
        style={{
          fontSize: 22,
          fontWeight: 600,
          color: "var(--text-primary)",
          letterSpacing: "-0.02em",
          marginTop: 8,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function PaymentRow({
  entry,
  isLast,
}: {
  entry: ContributionHistoryEntry;
  isLast: boolean;
}) {
  const pill = statusPill(entry.status);
  const isDone = entry.status === "confirmed" || entry.status === "paid_out";
  const iconBg = isDone ? "var(--bg-accent-muted)" : "var(--bg-surface-2)";
  const iconFg = isDone ? "var(--green)" : "var(--text-muted)";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "14px 16px",
        borderBottom: isLast ? "none" : "0.5px solid var(--border-subtle)",
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: "50%",
          background: iconBg,
          color: iconFg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          fontSize: 13,
          fontWeight: 700,
        }}
      >
        {entry.round.group.name.slice(0, 1).toUpperCase()}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>
          {entry.round.group.name} · Round {entry.round.roundNumber}
        </div>
        <div
          style={{
            fontSize: 10,
            color: "var(--text-muted)",
            fontFamily: "ui-monospace, monospace",
            marginTop: 2,
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>{entry.transactionRef ?? entry.paymentMethod}</span>
          <span>·</span>
          <span>{formatDate(entry.paidAt)}</span>
        </div>
      </div>
      <span
        style={{
          background: pill.bg,
          color: pill.fg,
          fontSize: 10,
          fontWeight: 600,
          padding: "3px 8px",
          borderRadius: 999,
          letterSpacing: "0.02em",
        }}
      >
        {pill.label}
      </span>
      <div
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: "var(--text-secondary)",
          fontVariantNumeric: "tabular-nums",
          minWidth: 70,
          textAlign: "right",
        }}
      >
        −{formatAmount(entry.amount, entry.currency)}
      </div>
    </div>
  );
}
