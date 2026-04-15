import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AppLayout } from "../layouts/AppLayout";
import {
  listMarketplaceGroups,
  joinMarketplaceGroup,
  type MarketplaceGroup,
} from "../features/marketplace/api";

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
  padding: 18,
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

function formatAmount(amount: string, currency: string) {
  const symbol = currency === "USD" ? "$" : currency === "LRD" ? "L$" : "";
  return `${symbol}${Number(amount).toLocaleString()}`;
}

function DeadlinePill({ hoursLeft }: { hoursLeft: number | null }) {
  if (hoursLeft === null) {
    return (
      <span style={pill("var(--bg-surface-2)", "var(--text-muted)")}>No deadline</span>
    );
  }
  if (hoursLeft <= 0) return <span style={pill("rgba(226,75,74,0.12)", "var(--red)")}>Closed</span>;
  const urgent = hoursLeft < 24;
  const soon = hoursLeft < 72;
  if (urgent) {
    return <span style={pill("rgba(226,75,74,0.12)", "var(--red)")}>{hoursLeft}h left</span>;
  }
  if (soon) {
    return (
      <span style={pill("rgba(239,159,39,0.12)", "var(--amber)")}>
        {Math.round(hoursLeft / 24)}d left
      </span>
    );
  }
  return (
    <span style={pill("var(--bg-accent-muted)", "var(--green)")}>
      {Math.round(hoursLeft / 24)}d left
    </span>
  );
}

function pill(bg: string, fg: string): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    padding: "3px 8px",
    borderRadius: 999,
    background: bg,
    color: fg,
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: "0.02em",
  };
}

function GroupCard({
  group,
  onJoin,
  isJoining,
  error,
}: {
  group: MarketplaceGroup;
  onJoin: (id: string) => void;
  isJoining: boolean;
  error: string | null;
}) {
  const seatsPct = Math.round((group.memberCount / group.maxMembers) * 100);
  const locked = group.deadlineHoursLeft === 0 || group.seatsLeft === 0;

  return (
    <div style={CARD}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text-primary)",
              letterSpacing: "-0.01em",
            }}
          >
            {group.name}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
            Hosted by {group.admin.displayName ?? "an anonymous organizer"}
          </div>
        </div>
        <DeadlinePill hoursLeft={group.deadlineHoursLeft} />
      </div>

      {group.description && (
        <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          {group.description}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        <Stat label="Contribution" value={formatAmount(group.contributionAmount, group.currency)} />
        <Stat label="Frequency" value={capitalize(group.frequency)} />
        <Stat label="Seats" value={`${group.memberCount}/${group.maxMembers}`} />
      </div>

      <div
        style={{
          height: 3,
          background: "var(--border)",
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
        <div style={{ width: `${seatsPct}%`, height: "100%", background: "var(--green)" }} />
      </div>

      {error && (
        <div
          style={{
            fontSize: 11,
            color: "var(--red)",
            background: "rgba(226,75,74,0.08)",
            border: "0.5px solid rgba(226,75,74,0.3)",
            padding: "8px 10px",
            borderRadius: 8,
          }}
        >
          {error}
        </div>
      )}

      <button
        type="button"
        disabled={locked || isJoining}
        onClick={() => onJoin(group.id)}
        style={{
          marginTop: 2,
          alignSelf: "flex-start",
          background: locked ? "var(--bg-surface-2)" : "var(--green)",
          color: locked ? "var(--text-muted)" : "var(--text-on-accent)",
          fontWeight: 700,
          fontSize: 11,
          padding: "10px 16px",
          borderRadius: 10,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          opacity: isJoining ? 0.6 : 1,
          cursor: locked ? "not-allowed" : "pointer",
        }}
      >
        {locked ? "Closed" : isJoining ? "Joining…" : `Join · ${group.seatsLeft} seat${group.seatsLeft === 1 ? "" : "s"} left`}
      </button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={LABEL}>{label}</div>
      <div
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: "var(--text-primary)",
          marginTop: 4,
          letterSpacing: "-0.01em",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function MarketplacePage() {
  const qc = useQueryClient();
  const [errorFor, setErrorFor] = useState<Record<string, string>>({});

  const query = useQuery({
    queryKey: ["marketplace", "groups"],
    queryFn: listMarketplaceGroups,
    refetchInterval: 60_000,
  });

  const join = useMutation({
    mutationFn: (groupId: string) => joinMarketplaceGroup(groupId),
    onSuccess: () => {
      setErrorFor({});
      qc.invalidateQueries({ queryKey: ["marketplace", "groups"] });
      qc.invalidateQueries({ queryKey: ["member-dashboard"] });
    },
    onError: (err: { response?: { data?: { error?: string } }; message?: string }, groupId) => {
      const msg = err.response?.data?.error ?? err.message ?? "Could not join group";
      setErrorFor((prev) => ({ ...prev, [groupId]: msg }));
    },
  });

  return (
    <AppLayout>
      <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
        Marketplace
      </div>
      <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: -8, maxWidth: 640 }}>
        Open circles you can join right now. Meet the deadline, claim a seat, and you're in the
        next round.
      </div>

      {query.isLoading && (
        <div style={{ ...CARD, alignItems: "center", color: "var(--text-muted)", fontSize: 12 }}>
          Loading open groups…
        </div>
      )}

      {query.isError && (
        <div
          style={{
            ...CARD,
            borderColor: "rgba(226,75,74,0.4)",
            color: "var(--red)",
            fontSize: 12,
          }}
        >
          Could not load marketplace. Try again in a moment.
        </div>
      )}

      {query.data && query.data.length === 0 && (
        <div
          style={{
            ...CARD,
            alignItems: "center",
            textAlign: "center",
            padding: 32,
          }}
        >
          <div style={LABEL}>Empty</div>
          <div style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 6 }}>
            No open groups accepting members right now.
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
            Check back soon — or start your own.
          </div>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
          gap: 12,
        }}
      >
        {(query.data ?? []).map((g) => (
          <GroupCard
            key={g.id}
            group={g}
            onJoin={(id) => {
              setErrorFor((prev) => {
                const { [id]: _, ...rest } = prev;
                return rest;
              });
              join.mutate(id);
            }}
            isJoining={join.isPending && join.variables === g.id}
            error={errorFor[g.id] ?? null}
          />
        ))}
      </div>
    </AppLayout>
  );
}
