// /trust — Circle Score page (Phase 3 redesign)
//
// 5 sections:
//   1. Score hero — tier badge, score, trend, probation warning
//   2. Bucket breakdown — 5 scored factors with progress bars
//   3. Next actions — up to 3 actionable tips
//   4. Score history feed — recent score events
//   5. Privacy controls — profileVisibility + appearInLookups toggles

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../features/auth/useAuth";
import { AppLayout } from "../layouts/AppLayout";
import { CircleScoreBadge } from "../components/CircleScoreBadge";
import { api } from "../lib/api";
import type { CircleTier } from "../components/CircleScoreBadge";

// ---- Types ----------------------------------------------------------------

interface BucketResult {
  score: number;
  maxPossible: number;
}

interface ScoreBuckets {
  paymentBehavior: BucketResult;
  cycleCommitment: BucketResult;
  tenureDepth: BucketResult;
  socialSignals: BucketResult;
  verification: BucketResult;
}

interface NextAction {
  title: string;
  description: string;
  estimatedDelta: number;
  category: string;
}

interface ScoreResult {
  score: number;
  tier: CircleTier;
  buckets: ScoreBuckets;
  nextActions: NextAction[];
  metadata: {
    computedAt: string;
    probationActive: boolean;
    flags: string[];
  };
}

interface ScoreEvent {
  id: string;
  timestamp: string;
  delta: number;
  reason: string;
  bucket: string;
  scoreBefore: number;
  scoreAfter: number;
}

interface PrivacySettings {
  profileVisibility: "full" | "tier_only" | "hidden";
  appearInLookups: boolean;
}

// ---- API helpers -----------------------------------------------------------

async function fetchMyScore(userId: string): Promise<ScoreResult> {
  const res = await api.get(`/score/${userId}`);
  return res.data.data as ScoreResult;
}

async function fetchScoreHistory(userId: string): Promise<ScoreEvent[]> {
  const res = await api.get(`/score/${userId}/history`, { params: { limit: 20 } });
  return res.data.data as ScoreEvent[];
}

async function fetchPrivacy(): Promise<PrivacySettings> {
  const res = await api.get("/account/privacy");
  return res.data.data as PrivacySettings;
}

async function updatePrivacy(settings: Partial<PrivacySettings>): Promise<PrivacySettings> {
  const res = await api.patch("/account/privacy", settings);
  return res.data.data as PrivacySettings;
}

async function triggerRecompute(userId: string): Promise<void> {
  await api.post(`/score/${userId}/recompute`);
}

// ---- Styles ----------------------------------------------------------------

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
  padding: 20,
};

// ---- Subcomponents ---------------------------------------------------------

const BUCKET_LABEL: Record<string, string> = {
  paymentBehavior: "Payment behaviour",
  cycleCommitment: "Cycle commitment",
  tenureDepth: "Tenure & depth",
  socialSignals: "Social signals",
  verification: "Verification",
};

const BUCKET_DESC: Record<string, string> = {
  paymentBehavior: "On-time payments, streak, cure rate",
  cycleCommitment: "Completed cycles, exit record",
  tenureDepth: "Time active, circle sizes",
  socialSignals: "Vouches, invites, organiser record",
  verification: "KYC level",
};

function BucketBar({ name, bucket }: { name: string; bucket: BucketResult }) {
  const pct = Math.round((bucket.score / bucket.maxPossible) * 100);
  const color = pct >= 75 ? "var(--green)" : pct >= 40 ? "var(--amber)" : "var(--red)";
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>
            {BUCKET_LABEL[name] ?? name}
          </div>
          <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 1 }}>
            {BUCKET_DESC[name]}
          </div>
        </div>
        <div style={{ fontSize: 12, fontFamily: "ui-monospace, monospace", color: "var(--text-secondary)", flexShrink: 0, marginLeft: 12 }}>
          {bucket.score} / {bucket.maxPossible}
        </div>
      </div>
      <div style={{ height: 4, background: "var(--border)", borderRadius: 2, overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: color, transition: "width 600ms ease" }} />
      </div>
    </div>
  );
}

function ScoreEventRow({ event }: { event: ScoreEvent }) {
  const isPositive = event.delta >= 0;
  const deltaLabel = isPositive ? `+${event.delta}` : `${event.delta}`;
  const color = event.delta > 0 ? "var(--green)" : event.delta < 0 ? "var(--red)" : "var(--text-muted)";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 0",
        borderBottom: "0.5px solid var(--border-subtle)",
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: event.delta > 0 ? "var(--bg-accent-muted)" : "rgba(226,75,74,0.1)",
          color,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 10,
          fontWeight: 700,
          flexShrink: 0,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {deltaLabel}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>
          {event.reason}
        </div>
        <div style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "ui-monospace, monospace", marginTop: 1 }}>
          {event.scoreBefore} → {event.scoreAfter} · {new Date(event.timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
        </div>
      </div>
      <div style={{ fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
        {event.bucket}
      </div>
    </div>
  );
}

function ActionCard({ action }: { action: NextAction }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        background: "var(--bg-surface-2)",
        borderRadius: "var(--radius-sm)",
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: "var(--bg-accent-muted)",
          color: "var(--green)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 10,
          fontWeight: 700,
          flexShrink: 0,
        }}
      >
        +{action.estimatedDelta}
      </div>
      <div>
        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>
          {action.title}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 3 }}>
          {action.description}
        </div>
      </div>
    </div>
  );
}

// ---- Privacy controls ------------------------------------------------------

function PrivacySection() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["account-privacy"],
    queryFn: fetchPrivacy,
    staleTime: 60_000,
  });

  const mutation = useMutation({
    mutationFn: updatePrivacy,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["account-privacy"] }),
  });

  const settings = query.data;

  if (query.isLoading) {
    return <div style={{ ...CARD }}><div style={{ fontSize: 12, color: "var(--text-muted)" }}>Loading…</div></div>;
  }

  if (!settings) return null;

  return (
    <div style={{ ...CARD, display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={LABEL}>Privacy controls</div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>Score visibility</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
            What others see when they look you up
          </div>
        </div>
        <select
          value={settings.profileVisibility}
          disabled={mutation.isPending}
          onChange={(e) =>
            mutation.mutate({ profileVisibility: e.target.value as PrivacySettings["profileVisibility"] })
          }
          style={{
            fontSize: 11,
            padding: "6px 10px",
            borderRadius: 8,
            border: "0.5px solid var(--border)",
            background: "var(--bg-surface)",
            color: "var(--text-primary)",
            cursor: "pointer",
          }}
        >
          <option value="full">Full view</option>
          <option value="tier_only">Tier only</option>
          <option value="hidden">Hidden</option>
        </select>
      </div>

      <div style={{ height: "0.5px", background: "var(--border)" }} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>Phone search</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
            Allow others to find you by phone number
          </div>
        </div>
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate({ appearInLookups: !settings.appearInLookups })}
          style={{
            width: 36,
            height: 20,
            borderRadius: 10,
            background: settings.appearInLookups ? "var(--green)" : "var(--border)",
            border: "none",
            cursor: "pointer",
            transition: "background 150ms",
            position: "relative",
          }}
          aria-label={settings.appearInLookups ? "Disable phone search" : "Enable phone search"}
        >
          <span
            style={{
              position: "absolute",
              top: 2,
              left: settings.appearInLookups ? 18 : 2,
              width: 16,
              height: 16,
              borderRadius: "50%",
              background: "#fff",
              transition: "left 150ms",
            }}
          />
        </button>
      </div>
    </div>
  );
}

// ---- Main page -------------------------------------------------------------

export function TrustScorePage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [recomputing, setRecomputing] = useState(false);

  const scoreQuery = useQuery({
    queryKey: ["my-score", user?.id],
    queryFn: () => fetchMyScore(user!.id),
    enabled: !!user,
    staleTime: 60_000,
  });

  const historyQuery = useQuery({
    queryKey: ["my-score-history", user?.id],
    queryFn: () => fetchScoreHistory(user!.id),
    enabled: !!user,
    staleTime: 60_000,
  });

  async function handleRecompute() {
    if (!user || recomputing) return;
    setRecomputing(true);
    try {
      await triggerRecompute(user.id);
      await qc.invalidateQueries({ queryKey: ["my-score"] });
      await qc.invalidateQueries({ queryKey: ["my-score-history"] });
    } finally {
      setRecomputing(false);
    }
  }

  const result = scoreQuery.data;

  return (
    <AppLayout>
      {/* Section 1: Score hero */}
      <div>
        <div style={LABEL}>Circle Score</div>
        <div
          style={{
            fontSize: 22,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
            marginTop: 4,
          }}
        >
          Your trust standing
        </div>
        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6, maxWidth: 560 }}>
          Your Circle Score reflects payment behaviour, commitment, and social trust.
          Group admins see your tier before accepting marketplace applications.
        </div>
      </div>

      <div
        style={{
          ...CARD,
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        {scoreQuery.isLoading ? (
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Computing your score…</div>
        ) : scoreQuery.isError ? (
          <div style={{ textAlign: "center", padding: 32 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginBottom: 6 }}>
              Couldn&apos;t load your Circle Score
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 16 }}>
              There was a problem fetching your score. This is usually temporary.
            </div>
            <button
              type="button"
              onClick={() => scoreQuery.refetch()}
              style={{
                background: "var(--green)",
                color: "var(--text-on-accent)",
                fontWeight: 600,
                fontSize: 11,
                padding: "8px 16px",
                borderRadius: 8,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                cursor: "pointer",
                border: "none",
              }}
            >
              Retry
            </button>
          </div>
        ) : result ? (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
              <div>
                <div style={LABEL}>Score</div>
                <div
                  style={{
                    fontSize: 64,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    letterSpacing: "-3px",
                    lineHeight: 1,
                    marginTop: 8,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {result.score}
                  <span style={{ fontSize: 18, color: "var(--text-muted)", fontWeight: 500, letterSpacing: "-0.5px" }}>
                    /1000
                  </span>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                <CircleScoreBadge
                  summary={{ tier: result.tier, score: result.score }}
                  variant="full"
                  showScore={false}
                />
                {result.metadata.probationActive && (
                  <span
                    style={{
                      fontSize: 10,
                      padding: "3px 8px",
                      borderRadius: 999,
                      background: "rgba(239,159,39,0.12)",
                      color: "var(--amber)",
                      fontWeight: 600,
                    }}
                  >
                    Probation active
                  </span>
                )}
              </div>
            </div>

            <div style={{ height: 6, background: "var(--border)", borderRadius: 3, overflow: "hidden" }}>
              <div
                style={{
                  width: `${result.score / 10}%`,
                  height: "100%",
                  background: "var(--green)",
                  transition: "width 800ms ease",
                }}
              />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                onClick={handleRecompute}
                disabled={recomputing}
                style={{
                  fontSize: 10,
                  padding: "5px 12px",
                  borderRadius: 8,
                  border: "0.5px solid var(--border)",
                  background: "var(--bg-surface)",
                  color: "var(--text-secondary)",
                  cursor: recomputing ? "not-allowed" : "pointer",
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                  fontWeight: 600,
                }}
              >
                {recomputing ? "Updating…" : "Refresh score"}
              </button>
              <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
                Last computed {new Date(result.metadata.computedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
          </>
        ) : null}
      </div>

      {/* Section 2: Bucket breakdown */}
      {result && (
        <div style={{ ...CARD, display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={LABEL}>Score breakdown</div>
          {Object.entries(result.buckets).map(([name, bucket]) => (
            <BucketBar key={name} name={name} bucket={bucket as BucketResult} />
          ))}
        </div>
      )}

      {/* Section 3: Next actions */}
      {result && result.nextActions.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={LABEL}>Ways to improve</div>
          {result.nextActions.map((action, i) => (
            <ActionCard key={i} action={action} />
          ))}
        </div>
      )}

      {/* Section 4: Score history */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={LABEL}>Score history</div>
        <div
          style={{
            ...CARD,
            padding: "4px 20px",
          }}
        >
          {historyQuery.isLoading ? (
            <div style={{ padding: "16px 0", fontSize: 12, color: "var(--text-muted)" }}>Loading…</div>
          ) : historyQuery.isError ? (
            <div style={{ textAlign: "center", padding: 32 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginBottom: 6 }}>
                Couldn&apos;t load score history
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 16 }}>
                There was a problem fetching your score history. This is usually temporary.
              </div>
              <button
                type="button"
                onClick={() => historyQuery.refetch()}
                style={{
                  background: "var(--green)",
                  color: "var(--text-on-accent)",
                  fontWeight: 600,
                  fontSize: 11,
                  padding: "8px 16px",
                  borderRadius: 8,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  cursor: "pointer",
                  border: "none",
                }}
              >
                Retry
              </button>
            </div>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <div style={{ padding: "16px 0", fontSize: 12, color: "var(--text-muted)" }}>
              No score events yet. Make your first contribution to start building history.
            </div>
          ) : (
            (historyQuery.data ?? []).map((event) => (
              <ScoreEventRow key={event.id} event={event} />
            ))
          )}
        </div>
      </div>

      {/* Section 5: Privacy controls */}
      <PrivacySection />
    </AppLayout>
  );
}
