// ============================================================================
// Circle Score — tier constants (single source of truth)
//
// These values must match:
//   - tierFromScore.ts (score → tier mapping)
//   - schema.prisma CircleTier enum (tier name strings)
//   - UI CircleScoreBadge component (colours, labels)
//   - Any enforcement gate that reads User.tier
//
// Never hard-code tier thresholds outside this file.
// ============================================================================

export type Tier = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface TierConfig {
  /** Inclusive minimum score to be in this tier. */
  minScore: number;
  /** Inclusive maximum score to be in this tier. */
  maxScore: number;
  /** Score at which a user is considered "continuous" — no longer at risk of
   *  dropping back.  Defined as minScore + 50 so there is a small buffer. */
  continuousThreshold: number;
  /** Maximum concurrent active circle memberships allowed. */
  maxConcurrentCircles: number;
  /** Maximum total monthly contribution across all circles (USD). */
  maxMonthlyUsd: number;
  /** Hex colour for UI rendering. */
  color: string;
  /** Human-friendly label. */
  label: string;
}

export const TIER_CONFIG: Record<Tier, TierConfig> = {
  bronze: {
    minScore: 0,
    maxScore: 499,
    continuousThreshold: 50,  // 0 + 50
    maxConcurrentCircles: 1,
    maxMonthlyUsd: 50,
    color: '#CD7F32',
    label: 'Bronze',
  },
  silver: {
    minScore: 500,
    maxScore: 699,
    continuousThreshold: 550, // 500 + 50
    maxConcurrentCircles: 2,
    maxMonthlyUsd: 200,
    color: '#C0C0C0',
    label: 'Silver',
  },
  gold: {
    minScore: 700,
    maxScore: 849,
    continuousThreshold: 750, // 700 + 50
    maxConcurrentCircles: 4,
    maxMonthlyUsd: 500,
    color: '#FFD700',
    label: 'Gold',
  },
  platinum: {
    minScore: 850,
    maxScore: 1000,
    continuousThreshold: 900, // 850 + 50
    maxConcurrentCircles: Infinity,
    maxMonthlyUsd: Infinity,
    color: '#E5E4E2',
    label: 'Platinum',
  },
};

/** Ordered list of tiers from lowest to highest — useful for iteration. */
export const TIER_ORDER: Tier[] = ['bronze', 'silver', 'gold', 'platinum'];

/** Score assigned to new users (cold-start silver). */
export const COLD_START_SCORE = 600;

/** Tier assigned at cold-start. */
export const COLD_START_TIER: Tier = 'silver';

/**
 * Return TierConfig for the given score.
 * Safe to call with any integer 0–1000.
 */
export function tierConfigFromScore(score: number): TierConfig {
  if (score >= 850) return TIER_CONFIG.platinum;
  if (score >= 700) return TIER_CONFIG.gold;
  if (score >= 500) return TIER_CONFIG.silver;
  return TIER_CONFIG.bronze;
}
