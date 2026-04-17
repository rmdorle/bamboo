// ============================================================================
// Bucket 2: Cycle Commitment — max 200 pts
//
// Sub-metric breakdown:
//   Post-payout completion rate   100 pts  (50 %)
//   Weighted cycles completed      60 pts  (30 %)
//   Dropout severity score         40 pts  (20 %)
// ============================================================================

import type { BucketResult, MembershipInput } from '../types.js';
import { linearDecay, piecewiseLerp } from '../timeDecay.js';

// Cadence multipliers for the weighted-cycles sub-metric.
const CADENCE_MULTIPLIER: Record<string, number> = {
  weekly: 1.3,
  biweekly: 1.15,
  monthly: 1.0,
};

// Penalty points per exit type for the dropout-severity sub-metric.
const EXIT_PENALTY: Record<string, number> = {
  clean_post_payout:   10,
  noticed_pre_payout:  30,
  silent_pre_payout:   80,
  post_payout_warning: 30,
  post_payout_drift:   80,
  post_payout_ghost:  200,
};

// Exit types that can appear on still-active members (post-payout non-payment track).
const ACTIVE_POST_PAYOUT_PENALTIES = new Set([
  'post_payout_warning',
  'post_payout_drift',
  'post_payout_ghost',
]);

// ---- Sub-metrics -----------------------------------------------------------

/**
 * Post-payout completion rate (max 100 pts).
 *
 * For both finite and recurring groups: did the member stay after receiving
 * their payout?  "Stayed" = still active OR exited cleanly (clean_post_payout).
 * Zero payouts received → neutral baseline 70 pts (insufficient data).
 */
function scorePostPayoutCompletion(memberships: MembershipInput[]): number {
  const withPayout = memberships.filter((m) => m.payoutReceivedAt !== null);

  if (withPayout.length === 0) return 70;

  // Active members on the post-payout penalty track (warning/drift/ghost) did NOT
  // stay committed — exclude them from the "stayed" count even though status='active'.
  const stayed = withPayout.filter(
    (m) =>
      (m.status === 'active' && !ACTIVE_POST_PAYOUT_PENALTIES.has(m.exitType ?? '')) ||
      m.exitType === 'clean_post_payout',
  );

  const rate = stayed.length / withPayout.length;
  return rate * 100;
}

/**
 * Weighted cycles completed (max 60 pts).
 *
 * Each cycle is weighted by cadence (more-frequent = harder) and contribution
 * size (sqrt to prevent one large cycle from dominating).
 *
 * Score mapping: 0 → 0, 5 → 30, 15 → 50, 30+ → 60 (diminishing returns)
 */
function scoreWeightedCycles(memberships: MembershipInput[]): number {
  let totalWeighted = 0;

  for (const m of memberships) {
    if (m.cyclesCompleted === 0) continue;
    const cadence = CADENCE_MULTIPLIER[m.groupFrequency] ?? 1.0;
    const sizeWeight = Math.sqrt(Math.max(0, m.contributionAmount) / 100);
    totalWeighted += m.cyclesCompleted * cadence * sizeWeight;
  }

  // Piecewise: (0 → 0), (5 → 30), (15 → 50), (30 → 60)
  return piecewiseLerp(totalWeighted, [
    [0, 0],
    [5, 30],
    [15, 50],
    [30, 60],
  ]);
}

/**
 * Dropout severity score (max 40 pts).
 *
 * Looks back 24 months at exits; each exit penalty is decay-weighted so old
 * bad behaviour matters less than recent bad behaviour.
 * No exits in 24 months → full 40 pts.
 */
function scoreDropoutSeverity(memberships: MembershipInput[], now: Date): number {
  const cutoff = new Date(now.getTime() - 24 * 30 * 24 * 60 * 60 * 1000);

  // Historical exits (formally removed members with a classified departure type).
  const exits = memberships.filter(
    (m) => m.leftAt !== null && m.leftAt >= cutoff && m.exitType !== null,
  );

  // Active members on the post-payout penalty track (warning/drift/ghost while
  // still inside the group).  These carry an ongoing penalty — use exitClassifiedAt
  // as the decay anchor so the penalty fades the same way as historical exits.
  const activePenalised = memberships.filter(
    (m) => m.leftAt === null && ACTIVE_POST_PAYOUT_PENALTIES.has(m.exitType ?? ''),
  );

  if (exits.length === 0 && activePenalised.length === 0) return 40;

  let rawPenalty = 0;

  for (const m of exits) {
    const penalty = EXIT_PENALTY[m.exitType!] ?? 0;
    const timeWeight = linearDecay(m.leftAt!, now, 24);
    rawPenalty += penalty * timeWeight;
  }

  for (const m of activePenalised) {
    const penalty = EXIT_PENALTY[m.exitType!] ?? 0;
    // exitClassifiedAt is when the penalty was first applied; null → use now (full weight).
    const anchor = m.exitClassifiedAt ?? now;
    const timeWeight = linearDecay(anchor, now, 24);
    rawPenalty += penalty * timeWeight;
  }

  return Math.max(0, 40 - rawPenalty / 10);
}

// ---- Main export -----------------------------------------------------------

export function calculateCycleCommitment(
  memberships: MembershipInput[],
  now: Date,
): BucketResult {
  const postPayoutScore = scorePostPayoutCompletion(memberships);
  const weightedCycleScore = scoreWeightedCycles(memberships);
  const dropoutScore = scoreDropoutSeverity(memberships, now);

  const total = postPayoutScore + weightedCycleScore + dropoutScore;

  const withPayout = memberships.filter((m) => m.payoutReceivedAt !== null);
  const totalCycles = memberships.reduce((s, m) => s + m.cyclesCompleted, 0);

  return {
    score: Math.round(total),
    maxPossible: 200,
    subMetrics: {
      postPayoutCompletion: {
        score: Math.round(postPayoutScore),
        weight: 0.50,
        raw: {
          withPayout: withPayout.length,
          stayed: withPayout.filter(
            (m) =>
              (m.status === 'active' && !ACTIVE_POST_PAYOUT_PENALTIES.has(m.exitType ?? '')) ||
              m.exitType === 'clean_post_payout',
          ).length,
        },
      },
      weightedCycles: {
        score: Math.round(weightedCycleScore),
        weight: 0.30,
        raw: { totalCycles },
      },
      dropoutSeverity: {
        score: Math.round(dropoutScore),
        weight: 0.20,
        raw: {
          exitsInLast24Months: memberships.filter(
            (m) =>
              m.leftAt !== null &&
              m.leftAt >= new Date(now.getTime() - 24 * 30 * 24 * 60 * 60 * 1000),
          ).length,
        },
      },
    },
  };
}
