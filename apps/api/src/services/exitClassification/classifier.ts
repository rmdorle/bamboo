// ============================================================================
// Exit Classifier — pure function, no I/O
//
// classifyExit(input) examines a member's post-payout payment history and
// communication record and returns the appropriate classification or the
// NO_CLASSIFICATION sentinel.
//
// Decision tree:
//   1. No payout received AND still active → NO_CLASSIFICATION
//   2. Left before receiving payout        → noticed_pre_payout / silent_pre_payout
//   3. Received payout (active or removed):
//      a. All post-payout payments settled AND left → clean_post_payout
//      b. All post-payout payments settled AND active → NO_CLASSIFICATION
//      c. Otherwise: build trailing uncommunicated miss streak (see below)
//         - 0 uncommunicated, left  → clean_post_payout
//         - 0 uncommunicated, active → NO_CLASSIFICATION
//         - first miss ≥ 30 days ago → post_payout_ghost  (silence threshold)
//         - 3+ consecutive uncommunicated → post_payout_ghost
//         - 2  consecutive uncommunicated → post_payout_drift
//         - 1  uncommunicated             → post_payout_warning
//
// "Trailing uncommunicated miss streak":
//   Starting after the last confirmed/cured payment (or from payoutReceivedAt
//   if no good payment exists post-payout), walk through missed payments in
//   dueDate order.  For each miss, the "communication window" spans from the
//   miss's own dueDate to the next payment's dueDate (or +cadenceDays for the
//   last slot).  A CommunicationEvent in that window forgives the miss and
//   RESETS the streak counter.  Uncommunicated misses extend the streak.
//   The resulting streak is the count used for escalation.
// ============================================================================

import {
  CADENCE_DAYS,
  PENALTIES,
  REVERSIBLE_EXIT_TYPES,
  reversalWindowMs,
  NO_CLASSIFICATION,
} from './types.js';
import type {
  ClassificationInput,
  ClassificationPayment,
  ClassificationCommunication,
  ClassificationResult,
  ExitClassification,
  GroupFrequency,
  MemberExitType,
} from './types.js';

// ============================================================================
// Helpers
// ============================================================================

function cadenceDaysFor(frequency: GroupFrequency): number {
  return CADENCE_DAYS[frequency];
}

/**
 * True when the group was paused before this payment's due date.
 * Mirrors `isExcusedByPause` in paymentBehavior.ts (strict `<`).
 */
function isExcusedByPause(p: ClassificationPayment): boolean {
  return p.groupPausedAt !== null && p.groupPausedAt < p.dueDate;
}

/** Find the last index in arr where predicate holds; returns -1 if none. */
function findLastIndex<T>(arr: T[], pred: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

/** Days between a past date and now (fractional). */
function daysAgo(date: Date, now: Date): number {
  return (now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000);
}

// ============================================================================
// Communication window check
// ============================================================================

/**
 * Given an ordered list of post-payout payments and the full communications
 * list, compute the "trailing uncommunicated miss streak":
 *
 *   Walk through `missedPayments` (already filtered to those after the last
 *   good payment) in dueDate order.  For each:
 *     - Window = [miss.dueDate, nextPayment.dueDate) — or +cadenceDays if last.
 *     - If any CommunicationEvent falls in that window → the miss is forgiven;
 *       reset the current streak to [].
 *     - Otherwise → extend the current streak with this miss.
 *
 *   Return the streak remaining at the end (may be empty).
 */
function trailingUncommunicatedMisses(
  allActivePostPayoutPayments: ClassificationPayment[],
  missedPayments: ClassificationPayment[],
  communications: ClassificationCommunication[],
  cadenceDays: number,
): ClassificationPayment[] {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  let streak: ClassificationPayment[] = [];

  for (const miss of missedPayments) {
    const missIdx = allActivePostPayoutPayments.findIndex((p) => p.id === miss.id);
    const windowStart = miss.dueDate;

    const nextPayment = allActivePostPayoutPayments[missIdx + 1];
    const windowEnd = nextPayment
      ? nextPayment.dueDate
      : new Date(miss.dueDate.getTime() + cadenceDays * MS_PER_DAY);

    const hasCommunication = communications.some(
      (c) => c.createdAt >= windowStart && c.createdAt < windowEnd,
    );

    if (hasCommunication) {
      streak = []; // communication covers this miss — reset streak
    } else {
      streak.push(miss);
    }
  }

  return streak;
}

// ============================================================================
// Classification builders
// ============================================================================

function makeClassification(
  exitType: MemberExitType,
  reason: string,
  cadenceDays: number,
  now: Date,
): ExitClassification {
  const reversible = REVERSIBLE_EXIT_TYPES.has(exitType);
  return {
    exitType,
    penalty: PENALTIES[exitType],
    reversibleUntil: reversible
      ? new Date(now.getTime() + reversalWindowMs(cadenceDays))
      : null,
    reason,
    requiresReview: false,
  };
}

// ============================================================================
// Main export
// ============================================================================

/**
 * Classify a group member's exit or post-payout payment behaviour.
 *
 * Pure function — accepts pre-hydrated ClassificationInput, returns
 * ExitClassification or NO_CLASSIFICATION.
 * Never reads from the database; never calls `new Date()`.
 */
export function classifyExit(input: ClassificationInput): ClassificationResult {
  const { member, group, payments, communications, now } = input;
  const cadenceDays = cadenceDaysFor(group.frequency);

  // ---- 1. Active member with no payout yet — nothing to classify ----------
  if (member.payoutReceivedAt === null && member.leftAt === null) {
    return NO_CLASSIFICATION;
  }

  // ---- 2. Pre-payout departure -------------------------------------------
  if (member.leftAt !== null && member.payoutReceivedAt === null) {
    // leave_flow event within 7 days before leftAt → noticed, otherwise silent
    const leftAtMs = member.leftAt.getTime();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    const hasLeaveFlow = communications.some(
      (c) =>
        c.type === 'leave_flow' &&
        c.createdAt.getTime() >= leftAtMs - sevenDaysMs &&
        c.createdAt <= member.leftAt!,
    );

    return hasLeaveFlow
      ? makeClassification('noticed_pre_payout', 'Member used leave flow before departure', cadenceDays, now)
      : makeClassification('silent_pre_payout', 'Member departed without using leave flow', cadenceDays, now);
  }

  // ---- 3. Post-payout path ------------------------------------------------
  // member.payoutReceivedAt is guaranteed non-null from here on.
  const payoutDate = member.payoutReceivedAt!;

  // Payments due after payout (and before formal departure if removed)
  const postPayoutPayments = payments
    .filter((p) => p.dueDate > payoutDate)
    .filter((p) => member.leftAt === null || p.dueDate <= member.leftAt)
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());

  // Exclude payments whose due date fell while the group was paused
  const activePostPayoutPayments = postPayoutPayments.filter((p) => !isExcusedByPause(p));

  // No scheduled payments after payout → clean exit if removed, nothing if active
  if (activePostPayoutPayments.length === 0) {
    if (member.leftAt !== null) {
      return makeClassification('clean_post_payout', 'No post-payout payments required', cadenceDays, now);
    }
    return NO_CLASSIFICATION;
  }

  // ---- Find the streak start: after the last confirmed/cured payment ------
  const SETTLED = new Set(['confirmed', 'cured', 'paid_out']);

  const lastGoodIdx = findLastIndex(activePostPayoutPayments, (p) => SETTLED.has(p.status));
  const streakPayments =
    lastGoodIdx >= 0
      ? activePostPayoutPayments.slice(lastGoodIdx + 1)
      : activePostPayoutPayments;

  const missedInStreak = streakPayments.filter((p) => p.status === 'missed');

  // No missed payments in the streak
  if (missedInStreak.length === 0) {
    if (member.leftAt !== null) {
      return makeClassification('clean_post_payout', 'All post-payout payments settled', cadenceDays, now);
    }
    return NO_CLASSIFICATION;
  }

  // ---- Compute trailing uncommunicated miss streak ------------------------
  const trailingMisses = trailingUncommunicatedMisses(
    activePostPayoutPayments,
    missedInStreak,
    communications,
    cadenceDays,
  );

  if (trailingMisses.length === 0) {
    // All misses had communication coverage
    if (member.leftAt !== null) {
      return makeClassification('clean_post_payout', 'All post-payout misses had communication', cadenceDays, now);
    }
    return NO_CLASSIFICATION;
  }

  // ---- Apply silence-duration threshold (overrides count rules) -----------
  //
  // If the FIRST uncommunicated miss in the trailing streak was 30+ days
  // ago, escalate to ghost regardless of count — prolonged silence without
  // communication is a stronger signal than the number of misses alone.
  const firstMissAgeDays = daysAgo(trailingMisses[0].dueDate, now);
  if (firstMissAgeDays >= 30) {
    return makeClassification(
      'post_payout_ghost',
      `First uncommunicated miss was ${Math.floor(firstMissAgeDays)} days ago (≥30 silence threshold)`,
      cadenceDays,
      now,
    );
  }

  // ---- Apply count-based escalation ---------------------------------------
  if (trailingMisses.length >= 3) {
    return makeClassification(
      'post_payout_ghost',
      `${trailingMisses.length} consecutive uncommunicated missed payments after payout`,
      cadenceDays,
      now,
    );
  }

  if (trailingMisses.length >= 2) {
    return makeClassification(
      'post_payout_drift',
      '2 consecutive uncommunicated missed payments after payout',
      cadenceDays,
      now,
    );
  }

  return makeClassification(
    'post_payout_warning',
    '1 uncommunicated missed payment after payout',
    cadenceDays,
    now,
  );
}
