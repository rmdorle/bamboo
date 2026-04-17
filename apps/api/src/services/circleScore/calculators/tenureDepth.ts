// ============================================================================
// Bucket 3: Tenure & Depth — max 150 pts
//
// Sub-metric breakdown:
//   Cycles completed lifetime         60 pts  (40 %)  log-scaled
//   Largest single cycle completed    45 pts  (30 %)  by contribution amount
//   Late-position cycles completed    30 pts  (20 %)  last-third payout order
//   Rolling 12-month activity         15 pts  (10 %)
// ============================================================================

import type { BucketResult, MembershipInput, PaymentInput } from '../types.js';
import { countDistinctMonths } from '../timeDecay.js';

const SCORED_STATUSES = new Set(['confirmed', 'cured', 'paid_out']);

// ---- Sub-metrics -----------------------------------------------------------

/**
 * Lifetime cycles completed, log-scaled to prevent infinite growth (max 60 pts).
 * 0 → 0, 3 → 18, 10 → 30, 100 → 60
 */
function scoreCyclesLifetime(memberships: MembershipInput[]): number {
  const total = memberships.reduce((s, m) => s + m.cyclesCompleted, 0);
  return Math.min(60, Math.log10(total + 1) * 30);
}

/**
 * Largest cycle completed by USD contribution amount (max 45 pts).
 * Uses the contribution amount of any membership where cycles were completed.
 */
function scoreLargestCycle(memberships: MembershipInput[]): number {
  const completed = memberships.filter((m) => m.cyclesCompleted > 0);
  if (completed.length === 0) return 0;

  const maxAmount = Math.max(...completed.map((m) => m.contributionAmount));

  if (maxAmount < 50) return 10;
  if (maxAmount < 200) return 20;
  if (maxAmount < 500) return 30;
  if (maxAmount < 1000) return 40;
  return 45;
}

/**
 * Late-position cycles completed (max 30 pts).
 * Late position = last ⌈totalPositions/3⌉ slots in payout order.
 * Score = min(30, count × 5).
 */
function scoreLatePositionCycles(memberships: MembershipInput[]): number {
  let latePositionCompletions = 0;

  for (const m of memberships) {
    if (m.cyclesCompleted === 0) continue;
    const threshold = Math.ceil(m.totalPositions / 3);
    const isLatePosition = m.payoutPosition > m.totalPositions - threshold;
    if (isLatePosition) latePositionCompletions += m.cyclesCompleted;
  }

  return Math.min(30, latePositionCompletions * 5);
}

/**
 * Rolling 12-month activity (max 15 pts).
 * - No successful payments in last 12 months → 0
 * - Payments exist but none in last 90 days → 4
 * - Some recent activity → 8 base + up to 7 more for month coverage
 */
function scoreRollingActivity(payments: PaymentInput[], now: Date): number {
  const days365 = 365 * 24 * 60 * 60 * 1000;
  const last12 = payments.filter(
    (p) =>
      p.dueDate >= new Date(now.getTime() - days365) &&
      SCORED_STATUSES.has(p.status),
  );

  if (last12.length === 0) return 0;

  const days90 = 90 * 24 * 60 * 60 * 1000;
  const last90 = last12.filter(
    (p) => p.dueDate >= new Date(now.getTime() - days90),
  );

  if (last90.length === 0) return 4; // stale but non-zero history

  const monthsWithPayment = countDistinctMonths(last12.map((p) => p.dueDate));
  return Math.min(15, 8 + (monthsWithPayment / 12) * 7);
}

// ---- Main export -----------------------------------------------------------

export function calculateTenureDepth(
  memberships: MembershipInput[],
  payments: PaymentInput[],
  now: Date,
): BucketResult {
  const cyclesScore = scoreCyclesLifetime(memberships);
  const largestCycleScore = scoreLargestCycle(memberships);
  const latePositionScore = scoreLatePositionCycles(memberships);
  const activityScore = scoreRollingActivity(payments, now);

  const total = cyclesScore + largestCycleScore + latePositionScore + activityScore;
  const totalCycles = memberships.reduce((s, m) => s + m.cyclesCompleted, 0);

  return {
    score: Math.round(total),
    maxPossible: 150,
    subMetrics: {
      cyclesLifetime: {
        score: Math.round(cyclesScore),
        weight: 0.40,
        raw: { totalCycles },
      },
      largestCycle: {
        score: Math.round(largestCycleScore),
        weight: 0.30,
        raw: {
          maxAmount: memberships
            .filter((m) => m.cyclesCompleted > 0)
            .reduce((max, m) => Math.max(max, m.contributionAmount), 0),
        },
      },
      latePositionCycles: {
        score: Math.round(latePositionScore),
        weight: 0.20,
        raw: { latePositionCompletions: Math.round(latePositionScore / 5) },
      },
      rollingActivity: {
        score: Math.round(activityScore),
        weight: 0.10,
        raw: {
          paymentsLast12Months: payments.filter(
            (p) =>
              p.dueDate >= new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000) &&
              SCORED_STATUSES.has(p.status),
          ).length,
        },
      },
    },
  };
}
