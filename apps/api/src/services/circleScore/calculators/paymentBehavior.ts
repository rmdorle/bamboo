// ============================================================================
// Bucket 1: Payment Behavior — max 500 pts
//
// Sub-metric breakdown:
//   Time-weighted on-time rate  200 pts  (40 %)
//   Median lateness ratio       100 pts  (20 %)
//   Cure metrics                125 pts  (25 %)  cure rate 75 + time-to-cure 50
//   Current streak               75 pts  (15 %)
// ============================================================================

import type { BucketResult, PaymentInput } from '../types.js';
import {
  halfLifeWeight,
  median,
  piecewiseLerp,
} from '../timeDecay.js';

// Payments with one of these statuses represent a payment outcome that should
// be factored into scoring.  'pending' future payments are excluded.
const SCORED_STATUSES = new Set(['confirmed', 'missed', 'cured', 'paid_out']);

// A payment is "on-time" if its lateness ratio is within the 10 % grace period.
const GRACE_RATIO = 0.10;

// ---- Helpers ---------------------------------------------------------------

/** True when a group pause before the due date excuses this payment. */
function isExcusedByPause(p: PaymentInput): boolean {
  return p.groupPausedAt !== null && p.groupPausedAt < p.dueDate;
}

/** True when a payment counts as "on-time" for scoring. */
function isOnTime(p: PaymentInput): boolean {
  if (isExcusedByPause(p)) return true;
  if (p.status === 'missed') return false;
  const ratio = p.latenessRatio ?? 0;
  return ratio <= GRACE_RATIO;
}

/** A payment was ever missed (permanently or later cured). */
function wasEverMissed(p: PaymentInput): boolean {
  if (p.status === 'missed') return true;
  if (p.status === 'cured') return true;
  // paid_out from a cured path retains cureTimeHours
  if (p.status === 'paid_out' && p.cureTimeHours !== null) return true;
  return false;
}

/** A payment was missed but later cured. */
function wasCured(p: PaymentInput): boolean {
  if (p.status === 'cured') return true;
  if (p.status === 'paid_out' && p.cureTimeHours !== null) return true;
  return false;
}

// ---- Sub-metrics -----------------------------------------------------------

/**
 * Time-weighted on-time rate (max 200 pts).
 * 12-month exponential half-life so recent behaviour dominates.
 */
function scoreTimeWeightedOnTime(payments: PaymentInput[], now: Date): number {
  const scored = payments.filter((p) => SCORED_STATUSES.has(p.status));
  if (scored.length === 0) return 200; // no history → neutral full score

  let weightedOnTime = 0;
  let totalWeight = 0;

  for (const p of scored) {
    const weight = halfLifeWeight(p.dueDate, now, 12);
    totalWeight += weight;
    if (isOnTime(p)) weightedOnTime += weight;
  }

  const rate = totalWeight > 0 ? weightedOnTime / totalWeight : 1;
  return rate * 200;
}

/**
 * Median lateness ratio over the last 90 days (max 100 pts).
 * Returns neutral 60 if fewer than 3 data points.
 */
function scoreMedianLateness(payments: PaymentInput[], now: Date): number {
  const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const recent = payments.filter(
    (p) => p.dueDate >= cutoff && SCORED_STATUSES.has(p.status),
  );

  if (recent.length < 3) return 60; // insufficient data — neutral

  const ratios = recent.map((p) => (p.status === 'missed' ? 1 : (p.latenessRatio ?? 0)));
  const med = median(ratios);

  // Piecewise: (0.10 → 100), (0.25 → 50), (0.50 → 25), (1.00 → 0)
  return piecewiseLerp(med, [
    [0.10, 100],
    [0.25, 50],
    [0.50, 25],
    [1.00, 0],
  ]);
}

/**
 * Cure metrics (max 125 pts = 75 cure-rate + 50 time-to-cure).
 */
function scoreCureMetrics(payments: PaymentInput[]): number {
  const everMissed = payments.filter(wasEverMissed);
  const cured = payments.filter(wasCured);

  // ---- Cure rate (75 pts) -------------------------------------------------
  let cureRateScore: number;
  if (everMissed.length === 0) {
    cureRateScore = 75; // perfect — no misses at all
  } else {
    const rate = cured.length / everMissed.length;
    cureRateScore = rate * 75;
  }

  // ---- Time to cure (50 pts) ----------------------------------------------
  let timeToCureScore: number;
  if (cured.length === 0) {
    // Either no missed payments, or none have been cured yet.
    // If none missed at all → full marks; if missed but uncured → 0 marks.
    timeToCureScore = everMissed.length === 0 ? 50 : 0;
  } else {
    const avgHours =
      cured.reduce((sum, p) => sum + (p.cureTimeHours ?? 0), 0) / cured.length;

    // Piecewise: (24h → 50), (72h → 35), (168h → 20), (336h → 5), (>336h → 0)
    timeToCureScore = piecewiseLerp(avgHours, [
      [24, 50],
      [72, 35],
      [168, 20],
      [336, 5],
      [337, 0],
    ]);
  }

  return cureRateScore + timeToCureScore;
}

/**
 * Current consecutive on-time payment streak (max 75 pts).
 * Streak counts across ALL groups; one missed/late payment breaks it.
 * Caps at 15 consecutive on-time payments (= 75 pts).
 */
function scoreStreak(payments: PaymentInput[], now: Date): number {
  // Only count payments that are in the past and have a resolution
  const resolved = payments
    .filter((p) => SCORED_STATUSES.has(p.status) && p.dueDate <= now)
    .sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime()); // newest first

  let streak = 0;
  for (const p of resolved) {
    if (isOnTime(p)) {
      streak++;
    } else {
      break; // streak ends on first non-on-time payment
    }
  }

  return Math.min(75, streak * 5);
}

// ---- Main export -----------------------------------------------------------

export function calculatePaymentBehavior(
  payments: PaymentInput[],
  now: Date,
): BucketResult {
  const onTimeScore = scoreTimeWeightedOnTime(payments, now);
  const latenessScore = scoreMedianLateness(payments, now);
  const cureScore = scoreCureMetrics(payments);
  const streakScore = scoreStreak(payments, now);

  const total = onTimeScore + latenessScore + cureScore + streakScore;

  return {
    score: Math.round(total),
    maxPossible: 500,
    subMetrics: {
      timeWeightedOnTime: {
        score: Math.round(onTimeScore),
        weight: 0.40,
        raw: {
          scored: payments.filter((p) => SCORED_STATUSES.has(p.status)).length,
        },
      },
      medianLateness: {
        score: Math.round(latenessScore),
        weight: 0.20,
        raw: {
          sampleSize: payments.filter(
            (p) =>
              p.dueDate >= new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) &&
              SCORED_STATUSES.has(p.status),
          ).length,
        },
      },
      cureMetrics: {
        score: Math.round(cureScore),
        weight: 0.25,
        raw: {
          everMissed: payments.filter(wasEverMissed).length,
          cured: payments.filter(wasCured).length,
        },
      },
      streak: {
        score: Math.round(streakScore),
        weight: 0.15,
        raw: { streakLength: Math.round(streakScore / 5) },
      },
    },
  };
}
