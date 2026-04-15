import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getAdminDashboard } from "../features/dashboard/api";
import { getMissedPayments } from "../features/dashboard/missedApi";
import { RecordContributionModal } from "../features/dashboard/RecordContributionModal";
import { AppLayout } from "../layouts/AppLayout";
import type { AdminDashboardData, RosterEntry } from "../features/dashboard/types";

const CARD: React.CSSProperties = {
  background: "var(--bg-surface)",
  border: "0.5px solid var(--border)",
  borderRadius: "var(--radius-md)",
  padding: 16,
};

const LABEL: React.CSSProperties = {
  fontSize: 10,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--text-muted)",
  fontWeight: 500,
};

function money(amount: string | number, currency: string) {
  const n = typeof amount === "string" ? Number(amount) : amount;
  const symbol = currency === "USD" ? "$" : currency === "LRD" ? "L$" : "";
  return `${symbol}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function MetricCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
}) {
  return (
    <div style={CARD}>
      <div style={LABEL}>{label}</div>
      <div
        style={{
          fontSize: 22,
          fontWeight: 600,
          color: "var(--text-primary)",
          letterSpacing: "-0.02em",
          marginTop: 10,
        }}
      >
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>{sub}</div>
      )}
    </div>
  );
}

function StaleRateBanner({
  rate,
}: {
  rate: AdminDashboardData["exchangeRate"];
}) {
  if (!rate) return null;
  if (!rate.isStale) return null;
  return (
    <div
      style={{
        background: "var(--bg-surface)",
        borderLeft: "3px solid var(--amber)",
        borderTop: "0.5px solid var(--border)",
        borderRight: "0.5px solid var(--border)",
        borderBottom: "0.5px solid var(--border)",
        borderRadius: "var(--radius-sm)",
        padding: "10px 14px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}
    >
      <div>
        <div style={{ fontSize: 11, color: "var(--amber)", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Exchange rate stale
        </div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
          1 USD = {Number(rate.usdToLrd).toFixed(2)} LRD · recorded{" "}
          {new Date(rate.recordedAt).toLocaleDateString()}
        </div>
      </div>
    </div>
  );
}

function RoundProgress({ data }: { data: AdminDashboardData }) {
  const round = data.currentRound;
  const pct = data.summary.percentComplete;
  return (
    <div style={CARD}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={LABEL}>Round {round?.roundNumber ?? "—"}</div>
        <div style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace" }}>
          {round ? new Date(round.dueDate).toLocaleDateString() : ""}
        </div>
      </div>
      <div
        style={{
          fontSize: 24,
          fontWeight: 600,
          color: "var(--text-primary)",
          letterSpacing: "-0.02em",
          marginTop: 10,
        }}
      >
        {money(data.summary.totalCollected, data.group.currency)}{" "}
        <span style={{ color: "var(--text-muted)", fontWeight: 400, fontSize: 14 }}>
          / {money(data.summary.totalExpected, data.group.currency)}
        </span>
      </div>
      <div
        style={{
          marginTop: 12,
          height: 3,
          background: "var(--border)",
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
        <div style={{ width: `${pct}%`, height: "100%", background: "var(--green)" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
        <span style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace" }}>
          {pct}% collected
        </span>
        {round?.recipient && (
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
            Payout: {round.recipient.displayName ?? round.recipient.phoneNumber}
          </span>
        )}
      </div>
    </div>
  );
}

function statusChip(status: RosterEntry["contributionStatus"]) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    confirmed: { bg: "var(--bg-accent-muted)", fg: "var(--green)", label: "Paid" },
    pending: { bg: "rgba(239,159,39,0.12)", fg: "var(--amber)", label: "Pending" },
    missing: { bg: "rgba(226,75,74,0.12)", fg: "var(--red)", label: "Missing" },
    reversed: { bg: "rgba(226,75,74,0.12)", fg: "var(--red)", label: "Reversed" },
    failed: { bg: "rgba(226,75,74,0.12)", fg: "var(--red)", label: "Failed" },
  };
  const p = map[status] ?? { bg: "var(--border)", fg: "var(--text-muted)", label: status };
  return (
    <span
      style={{
        background: p.bg,
        color: p.fg,
        padding: "3px 8px",
        borderRadius: 999,
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: "0.02em",
      }}
    >
      {p.label}
    </span>
  );
}

function MemberRow({
  entry,
  overdue,
  currency,
}: {
  entry: RosterEntry;
  overdue: boolean;
  currency: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 16px",
        borderBottom: "0.5px solid var(--border-subtle)",
        borderLeft: overdue ? "2px solid var(--red)" : "2px solid transparent",
      }}
    >
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: "50%",
          background: "var(--bg-accent-muted)",
          color: "var(--green)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 11,
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        {(entry.displayName ?? entry.phoneNumber).slice(0, 2).toUpperCase()}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>
          {entry.displayName ?? entry.phoneNumber}
        </div>
        <div style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace", marginTop: 2 }}>
          #{entry.payoutPosition} · {entry.transactionRef ?? entry.phoneNumber}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {statusChip(entry.contributionStatus)}
        <div
          style={{
            fontSize: 12,
            fontWeight: 600,
            color:
              entry.contributionStatus === "confirmed" ? "var(--green)" : "var(--text-secondary)",
            fontVariantNumeric: "tabular-nums",
            minWidth: 72,
            textAlign: "right",
          }}
        >
          {entry.amount ? money(entry.amount, currency) : "—"}
        </div>
      </div>
    </div>
  );
}

export function AdminDashboardPage() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const [recordOpen, setRecordOpen] = useState(false);

  const query = useQuery({
    queryKey: ["admin-dashboard", groupId],
    queryFn: () => getAdminDashboard(groupId!),
    enabled: !!groupId,
    refetchInterval: 30_000,
  });

  const missedQuery = useQuery({
    queryKey: ["missed", groupId],
    queryFn: () => getMissedPayments(groupId!),
    enabled: !!groupId,
    refetchInterval: 30_000,
  });

  if (query.isLoading) {
    return (
      <AppLayout>
        <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Loading…</div>
      </AppLayout>
    );
  }

  if (query.isError || !query.data) {
    return (
      <AppLayout>
        <div
          style={{
            background: "var(--bg-surface)",
            borderLeft: "3px solid var(--red)",
            borderRadius: "var(--radius-sm)",
            padding: "12px 14px",
            fontSize: 12,
            color: "var(--red)",
          }}
        >
          Could not load this group.
        </div>
      </AppLayout>
    );
  }

  const data = query.data;
  const missedUserIds = new Set((missedQuery.data ?? []).map((m: any) => m.userId ?? m.user?.id));

  return (
    <AppLayout>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <button
          type="button"
          onClick={() => navigate("/dashboard")}
          style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 500 }}
        >
          ← Dashboard
        </button>
        <Link
          to={`/groups/${data.group.id}`}
          style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace" }}
        >
          Settings →
        </Link>
      </div>

      <div>
        <div style={LABEL}>Admin view</div>
        <div
          style={{
            fontSize: 24,
            fontWeight: 600,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
            marginTop: 6,
          }}
        >
          {data.group.name}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, textTransform: "capitalize" }}>
          {data.group.frequency} · {money(data.group.contributionAmount, data.group.currency)} ·{" "}
          {data.memberRoster.length}/{data.group.maxMembers} members
        </div>
      </div>

      <StaleRateBanner rate={data.exchangeRate} />

      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 12 }}>
        <RoundProgress data={data} />
        <MetricCard
          label="Missed payments"
          value={missedQuery.data?.length ?? 0}
          sub={missedQuery.data?.length ? "Needs follow-up" : "All caught up"}
        />
        <MetricCard
          label="Members"
          value={`${data.memberRoster.length}/${data.group.maxMembers}`}
          sub={data.group.status}
        />
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={() => setRecordOpen(true)}
          style={{
            background: "var(--green)",
            color: "var(--text-on-accent)",
            fontWeight: 600,
            fontSize: 11,
            padding: "9px 14px",
            borderRadius: 8,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
          }}
        >
          Record contribution
        </button>
      </div>

      <div style={LABEL}>Member roster</div>
      <div
        style={{
          background: "var(--bg-surface)",
          border: "0.5px solid var(--border)",
          borderRadius: "var(--radius-md)",
          overflow: "hidden",
        }}
      >
        {data.memberRoster.map((entry) => (
          <MemberRow
            key={entry.userId}
            entry={entry}
            overdue={missedUserIds.has(entry.userId) || entry.contributionStatus === "missing"}
            currency={data.group.currency}
          />
        ))}
      </div>

      <RecordContributionModal
        open={recordOpen}
        groupId={data.group.id}
        roundId={data.currentRound?.id ?? null}
        onClose={() => setRecordOpen(false)}
      />
    </AppLayout>
  );
}
