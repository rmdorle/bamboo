// CircleScoreBadge — shows tier name + icon. Raw score is intentionally hidden
// from peer views to prevent gaming. Hover reveals onTimeRate, cyclesCompleted,
// and memberSince.
//
// Tier colors:
//   Bronze   #CD7F32
//   Silver   #C0C0C0
//   Gold     #FFD700
//   Platinum #E5E4E2

import { cn } from "../lib/cn";

export type CircleTier = "bronze" | "silver" | "gold" | "platinum";

export interface CircleScoreSummary {
  score?: number; // only present for self / admin views
  tier: CircleTier;
  onTimeRate?: number;
  cyclesCompleted?: number;
  memberSince?: string;
  trendDirection?: number;
}

interface Props {
  summary: CircleScoreSummary;
  variant?: "compact" | "full";
  showScore?: boolean; // self / admin can opt in to showing raw score
  className?: string;
}

const TIER_COLOR: Record<CircleTier, string> = {
  bronze: "#CD7F32",
  silver: "#C0C0C0",
  gold: "#FFD700",
  platinum: "#E5E4E2",
};

const TIER_BG: Record<CircleTier, string> = {
  bronze: "bg-amber-950/10 border-amber-800/20",
  silver: "bg-zinc-100 border-zinc-300/50",
  gold: "bg-yellow-50 border-yellow-300/50",
  platinum: "bg-slate-50 border-slate-200",
};

const TIER_TEXT: Record<CircleTier, string> = {
  bronze: "text-amber-800",
  silver: "text-zinc-600",
  gold: "text-yellow-700",
  platinum: "text-slate-600",
};

const TIER_LABEL: Record<CircleTier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

// Simple tier icon — a filled circle coloured with the tier colour
function TierDot({ tier, size = 8 }: { tier: CircleTier; size?: number }) {
  return (
    <span
      style={{
        display: "inline-block",
        width: size,
        height: size,
        borderRadius: "50%",
        background: TIER_COLOR[tier],
        flexShrink: 0,
      }}
    />
  );
}

function TrendArrow({ delta }: { delta: number }) {
  if (delta > 0)
    return <span style={{ color: "#22c55e", fontSize: 9 }}>▲</span>;
  if (delta < 0)
    return <span style={{ color: "#ef4444", fontSize: 9 }}>▼</span>;
  return null;
}

export function CircleScoreBadge({ summary, variant = "compact", showScore = false, className }: Props) {
  const tier = summary.tier;
  const label = TIER_LABEL[tier];

  const tooltip = [
    summary.cyclesCompleted != null && `${summary.cyclesCompleted} cycle${summary.cyclesCompleted !== 1 ? "s" : ""}`,
    summary.onTimeRate != null && `${Math.round(summary.onTimeRate * 100)}% on time`,
    summary.memberSince && `since ${new Date(summary.memberSince).toLocaleDateString(undefined, { month: "short", year: "numeric" })}`,
  ]
    .filter(Boolean)
    .join(" · ");

  if (variant === "full") {
    return (
      <span
        title={tooltip || undefined}
        className={cn(
          "inline-flex items-center gap-2 rounded-xl border px-3 py-1.5",
          TIER_BG[tier],
          className,
        )}
      >
        <TierDot tier={tier} size={8} />
        {showScore && summary.score != null && (
          <span className={cn("tabular font-mono text-sm font-semibold", TIER_TEXT[tier])}>
            {summary.score}
          </span>
        )}
        <span className={cn("text-xs font-semibold", TIER_TEXT[tier])}>
          {label}
        </span>
        {summary.trendDirection != null && (
          <TrendArrow delta={summary.trendDirection} />
        )}
      </span>
    );
  }

  return (
    <span
      title={tooltip || undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        TIER_BG[tier],
        TIER_TEXT[tier],
        className,
      )}
    >
      <TierDot tier={tier} size={6} />
      <span>{label}</span>
      {summary.trendDirection != null && (
        <TrendArrow delta={summary.trendDirection} />
      )}
    </span>
  );
}
