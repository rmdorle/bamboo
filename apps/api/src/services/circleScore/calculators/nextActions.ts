// ============================================================================
// Next Actions generator
//
// Produces at most 3 personalised suggestions ordered by estimatedDelta desc.
// Each suggestion targets the bucket that is furthest below its potential.
// ============================================================================

import type { BucketResult, NextAction, ScoreInput } from '../types.js';

interface Buckets {
  paymentBehavior: BucketResult;
  cycleCommitment: BucketResult;
  tenureDepth: BucketResult;
  socialSignals: BucketResult;
  verification: BucketResult;
}

export function generateNextActions(
  buckets: Buckets,
  input: ScoreInput,
): NextAction[] {
  const actions: NextAction[] = [];
  const totalCycles = input.memberships.reduce(
    (s, m) => s + m.cyclesCompleted,
    0,
  );
  const streakLen =
    buckets.paymentBehavior.subMetrics.streak?.raw &&
    typeof (buckets.paymentBehavior.subMetrics.streak.raw as Record<string, unknown>)
      .streakLength === 'number'
      ? ((buckets.paymentBehavior.subMetrics.streak.raw as Record<string, unknown>)
          .streakLength as number)
      : 0;

  // ---- Payment Behavior suggestions ----------------------------------------
  if (buckets.paymentBehavior.score < 350) {
    if (streakLen < 3) {
      actions.push({
        title: 'Pay on time',
        description: 'Complete your next 5 payments on time to rebuild your streak',
        estimatedDelta: 25,
        category: 'payment',
      });
    } else {
      actions.push({
        title: 'Pay on time',
        description: 'Keep paying on time — your score will recover over the next 2 cycles',
        estimatedDelta: 20,
        category: 'payment',
      });
    }
  } else if (
    buckets.paymentBehavior.subMetrics.cureMetrics?.raw &&
    (
      (buckets.paymentBehavior.subMetrics.cureMetrics.raw as Record<string, unknown>)
        .everMissed as number
    ) > 0
  ) {
    const cured = (
      buckets.paymentBehavior.subMetrics.cureMetrics.raw as Record<string, unknown>
    ).cured as number;
    const everMissed = (
      buckets.paymentBehavior.subMetrics.cureMetrics.raw as Record<string, unknown>
    ).everMissed as number;
    if (cured < everMissed) {
      actions.push({
        title: 'Pay on time',
        description: 'Catch up any overdue payments to improve your cure rate',
        estimatedDelta: 15,
        category: 'payment',
      });
    }
  }

  // ---- Cycle Commitment suggestions ----------------------------------------
  if (buckets.cycleCommitment.score < 100 && totalCycles < 3) {
    actions.push({
      title: 'Complete your cycle',
      description: 'Complete 2 more full group cycles to strengthen your commitment score',
      estimatedDelta: 20,
      category: 'cycle',
    });
  } else if (
    buckets.cycleCommitment.subMetrics.dropoutSeverity?.score !== undefined &&
    buckets.cycleCommitment.subMetrics.dropoutSeverity.score < 30
  ) {
    actions.push({
      title: 'Complete your cycle',
      description:
        'Stay through the end of your current circle — dropout penalties fade after 12 months',
      estimatedDelta: 12,
      category: 'cycle',
    });
  }

  // ---- Tenure suggestions --------------------------------------------------
  if (buckets.tenureDepth.score < 50 && totalCycles < 3) {
    actions.push({
      title: 'Stay active',
      description: 'Complete 2 more group cycles to improve your Tenure score',
      estimatedDelta: 20,
      category: 'tenure',
    });
  }

  // ---- Social suggestions --------------------------------------------------
  if (buckets.socialSignals.score < 30) {
    const activeVouches = input.vouches.received.filter(
      (v) => v.status === 'active',
    ).length;
    if (activeVouches === 0) {
      actions.push({
        title: 'Get vouched',
        description:
          'Ask a trusted member with a high Circle Score to vouch for you (+up to 15)',
        estimatedDelta: 15,
        category: 'social',
      });
    }
    if (input.invites.length === 0) {
      actions.push({
        title: 'Invite a friend',
        description:
          'Invite someone to Bamboo — successful invites earn Social Signal points',
        estimatedDelta: 8,
        category: 'social',
      });
    }
  }

  // ---- Verification suggestions --------------------------------------------
  if (buckets.verification.score < 20) {
    const kycLevel = input.user.kycLevel;
    if (kycLevel < 2) {
      actions.push({
        title: 'Verify your identity',
        description:
          'Verify your government ID to move from L1 → L2 and unlock +10 Verification points',
        estimatedDelta: 10,
        category: 'verification',
      });
    }
  }

  // Return top 3 by estimatedDelta desc
  return actions
    .sort((a, b) => b.estimatedDelta - a.estimatedDelta)
    .slice(0, 3);
}
