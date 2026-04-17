/**
 * @deprecated Use CircleScoreBadge instead (Phase 3 migration).
 * This file will be removed once all callsites are migrated.
 */
import { cn } from "../lib/cn";
export { CircleScoreBadge } from "./CircleScoreBadge";

export type ReliabilityRating = "great" | "good" | "fair" | "poor";

export interface ReliabilitySnapshot {
  score: number;
  onTimeCount: number;
  totalExpected: number;
  rating: ReliabilityRating;
}

interface Props {
  reliability: ReliabilitySnapshot;
  variant?: "full" | "compact";
  className?: string;
}

const RATING_LABEL: Record<ReliabilityRating, string> = {
  great: "Great",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
};

const TONE: Record<ReliabilityRating, string> = {
  great: "bg-emerald-50 text-emerald-700 border-emerald-100",
  good: "bg-teal-50 text-teal-700 border-teal-100",
  fair: "bg-amber-50 text-amber-800 border-amber-100",
  poor: "bg-rose-50 text-rose-700 border-rose-100",
};

const DOT: Record<ReliabilityRating, string> = {
  great: "bg-emerald-500",
  good: "bg-teal-500",
  fair: "bg-amber-500",
  poor: "bg-rose-500",
};

export function ReliabilityBadge({ reliability, variant = "compact", className }: Props) {
  const hasHistory = reliability.totalExpected > 0;

  if (variant === "full") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-2 rounded-xl border px-3 py-1.5",
          TONE[reliability.rating],
          className,
        )}
      >
        <span className={cn("inline-block h-1.5 w-1.5 rounded-full", DOT[reliability.rating])} />
        <span className="tabular font-mono text-sm font-semibold">
          {hasHistory ? `${reliability.score}%` : "—"}
        </span>
        <span className="text-xs font-medium uppercase tracking-widest">
          {hasHistory ? RATING_LABEL[reliability.rating] : "New"}
        </span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        TONE[reliability.rating],
        className,
      )}
      title={
        hasHistory
          ? `${reliability.onTimeCount} of ${reliability.totalExpected} on time`
          : "No payment history yet"
      }
    >
      <span className={cn("inline-block h-1 w-1 rounded-full", DOT[reliability.rating])} />
      <span className="tabular font-mono">
        {hasHistory ? `${reliability.score}%` : "new"}
      </span>
      {hasHistory && <span>{RATING_LABEL[reliability.rating]}</span>}
    </span>
  );
}
