import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../features/auth/useAuth";
import { getMemberDashboard } from "../features/dashboard/api";
import { AppLayout } from "../layouts/AppLayout";
import { CircleScoreBadge } from "../components/CircleScoreBadge";
import type { DashboardGroup, ContributionHistoryEntry } from "../features/dashboard/types";
import type { CircleScoreSummary } from "../components/CircleScoreBadge";

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function daysUntil(iso: string) {
  const diffMs = new Date(iso).getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function formatAmount(amount: string | number, currency: string) {
  const n = typeof amount === "string" ? Number(amount) : amount;
  const symbol = currency === "USD" ? "$" : currency === "LRD" ? "L$" : "";
  return `${symbol}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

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

function CircleScoreChip({ summary }: { summary: CircleScoreSummary }) {
  return (
    <CircleScoreBadge
      summary={summary}
      variant="compact"
    />
  );
}

function HeroCard({ group }: { group: DashboardGroup }) {
  const round = group.currentRound!;
  const amount = formatAmount(round.totalExpected, group.currency);
  return (
    <div
      style={{
        background: "var(--green)",
        borderRadius: "var(--radius-lg)",
        padding: 20,
        color: "#000",
      }}
    >
      <div
        style={{
          fontSize: 10,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
          color: "rgba(0,0,0,0.5)",
          fontWeight: 600,
        }}
      >
        Next payout
      </div>
      <div
        style={{
          fontSize: 32,
          fontWeight: 700,
          letterSpacing: "-1.5px",
          lineHeight: 1.1,
          marginTop: 6,
        }}
      >
        {amount}
      </div>
      <div style={{ fontSize: 11, color: "rgba(0,0,0,0.45)", marginTop: 4 }}>
        {group.currency === "USD" ? "USD" : group.currency} · {group.name} · Round {round.roundNumber}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <button
          type="button"
          style={{
            background: "rgba(0,0,0,0.12)",
            color: "#000",
            fontWeight: 600,
            fontSize: 10,
            padding: "8px 14px",
            borderRadius: 8,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
          }}
        >
          Pay now
        </button>
        <Link
          to={`/groups/${group.id}`}
          style={{
            background: "rgba(0,0,0,0.12)",
            color: "#000",
            fontWeight: 600,
            fontSize: 10,
            padding: "8px 14px",
            borderRadius: 8,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
          }}
        >
          View group
        </Link>
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  trailing,
  href,
}: {
  label: string;
  value: React.ReactNode;
  trailing?: React.ReactNode;
  href?: string;
}) {
  const body = (
    <>
      <div style={LABEL}>{label}</div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 10,
          gap: 8,
        }}
      >
        <div style={{ fontSize: 22, fontWeight: 600, color: "var(--text-primary)", letterSpacing: "-0.02em" }}>
          {value}
        </div>
        {trailing}
      </div>
    </>
  );
  if (href) {
    return (
      <a
        href={href}
        style={{
          ...CARD,
          display: "block",
          textDecoration: "none",
          cursor: "pointer",
          transition: "border-color 120ms ease, background 120ms ease",
        }}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLAnchorElement).style.borderColor = "rgba(0,194,122,0.4)";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLAnchorElement).style.borderColor = "var(--border)";
        }}
      >
        {body}
      </a>
    );
  }
  return <div style={CARD}>{body}</div>;
}

function DueBadge({ iso }: { iso: string }) {
  const d = daysUntil(iso);
  let bg = "var(--bg-accent-muted)";
  let fg = "var(--green)";
  if (d < 2) {
    bg = "rgba(226,75,74,0.12)";
    fg = "var(--red)";
  } else if (d < 7) {
    bg = "rgba(239,159,39,0.12)";
    fg = "var(--amber)";
  }
  return (
    <span
      style={{
        background: bg,
        color: fg,
        fontSize: 10,
        fontWeight: 600,
        padding: "3px 8px",
        borderRadius: 999,
        letterSpacing: "0.02em",
      }}
    >
      {d <= 0 ? "Due" : `${d}d`}
    </span>
  );
}

function GroupCard({ group }: { group: DashboardGroup }) {
  const round = group.currentRound;
  const collected = round ? Number(round.totalCollected) : 0;
  const expected = round ? Number(round.totalExpected) : 1;
  const pct = Math.min(100, Math.round((collected / expected) * 100));
  return (
    <Link to={`/groups/${group.id}`} style={{ ...CARD, display: "block" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{group.name}</div>
        <div style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace" }}>
          Round {round?.roundNumber ?? "—"}
        </div>
      </div>
      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
        {formatAmount(group.contributionAmount, group.currency)} · {group.frequency}
      </div>
      <div
        style={{
          marginTop: 14,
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
        {round && (
          <span style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace" }}>
            {new Date(round.dueDate).toLocaleDateString()}
          </span>
        )}
      </div>
    </Link>
  );
}

function PaymentRow({ entry, userId }: { entry: ContributionHistoryEntry; userId?: string }) {
  // contribution history = payments user made. Treat as "paid".
  const received = false;
  const bg = received ? "var(--bg-accent-muted)" : "var(--bg-surface-2)";
  const fg = received ? "var(--green)" : "var(--text-secondary)";
  const amountColor = received ? "var(--green)" : "var(--text-secondary)";
  const sign = received ? "+" : "−";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 16px",
        borderBottom: "0.5px solid var(--border-subtle)",
      }}
    >
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: "50%",
          background: bg,
          color: fg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          fontSize: 12,
          fontWeight: 600,
        }}
      >
        {entry.round.group.name.slice(0, 1).toUpperCase()}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>
          {entry.round.group.name} · Round {entry.round.roundNumber}
        </div>
        <div
          style={{
            fontSize: 10,
            color: "var(--text-muted)",
            fontFamily: "ui-monospace, monospace",
            marginTop: 2,
          }}
        >
          {entry.transactionRef ?? entry.paymentMethod}
          {userId ? "" : ""}
        </div>
      </div>
      <div style={{ textAlign: "right", fontSize: 13, fontWeight: 600, color: amountColor, fontVariantNumeric: "tabular-nums" }}>
        {sign}
        {formatAmount(entry.amount, entry.currency)}
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["member-dashboard"],
    queryFn: getMemberDashboard,
    refetchInterval: 30_000,
  });

  const data = query.data;
  const activeGroups = data?.allGroups.filter((g) => g.status === "active" && g.currentRound) ?? [];
  const nextGroup =
    activeGroups
      .filter((g) => g.currentRound && new Date(g.currentRound.dueDate).getTime() >= Date.now())
      .sort(
        (a, b) =>
          new Date(a.currentRound!.dueDate).getTime() -
          new Date(b.currentRound!.dueDate).getTime(),
      )[0] ?? null;

  const circleScore = data?.circleScore ?? { tier: "silver" as const, score: undefined };
  const firstName = (user?.displayName ?? "").split(" ")[0] || "there";

  return (
    <AppLayout>
      <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
        {greeting()}, {firstName}
      </div>

      {nextGroup ? (
        <HeroCard group={nextGroup} />
      ) : (
        <div
          style={{
            background: "var(--bg-surface)",
            border: "0.5px solid var(--border)",
            borderRadius: "var(--radius-lg)",
            padding: 20,
          }}
        >
          <div style={LABEL}>Next payout</div>
          <div style={{ fontSize: 16, color: "var(--text-secondary)", marginTop: 8 }}>
            No active rounds yet.
          </div>
          <Link
            to="/groups/new"
            style={{
              display: "inline-block",
              marginTop: 14,
              background: "var(--green)",
              color: "var(--text-on-accent)",
              fontWeight: 600,
              fontSize: 11,
              padding: "8px 14px",
              borderRadius: 8,
              textTransform: "uppercase",
              letterSpacing: "0.04em",
            }}
          >
            Start a group
          </Link>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        <MetricCard
          label="Circle Score"
          value={<CircleScoreChip summary={circleScore} />}
          href="/trust"
        />
        <MetricCard
          label="Active groups"
          value={activeGroups.length}
          href="#your-groups"
        />
        <MetricCard
          label="Next due"
          value={
            nextGroup?.currentRound
              ? new Date(nextGroup.currentRound.dueDate).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })
              : "—"
          }
          trailing={nextGroup?.currentRound && <DueBadge iso={nextGroup.currentRound.dueDate} />}
        />
      </div>

      {activeGroups.length > 0 && (
        <>
          <div id="your-groups" style={{ ...LABEL, marginTop: 8, scrollMarginTop: 16 }}>
            Active groups
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
              gap: 12,
            }}
          >
            {activeGroups.map((g) => (
              <GroupCard key={g.id} group={g} />
            ))}
          </div>
        </>
      )}

      <div style={{ ...LABEL, marginTop: 8 }}>Recent payments</div>
      <div
        style={{
          background: "var(--bg-surface)",
          border: "0.5px solid var(--border)",
          borderRadius: "var(--radius-md)",
          overflow: "hidden",
        }}
      >
        {query.isLoading ? (
          <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 12 }}>Loading…</div>
        ) : (data?.contributionHistory ?? []).length === 0 ? (
          <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 12 }}>
            No payments yet.
          </div>
        ) : (
          (data?.contributionHistory ?? [])
            .slice(0, 8)
            .map((e) => <PaymentRow key={e.id} entry={e} userId={user?.id} />)
        )}
      </div>
    </AppLayout>
  );
}
