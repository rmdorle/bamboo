// ============================================================================
// Exit Classification Service
//
// classifyAndPersistExit(memberId)
//   Hydrates ClassificationInput from DB, calls classifyExit(), persists all
//   changes in a single transaction: GroupMember update, ScoreEvent,
//   User.currentScore update, AuditLog, then enqueues score recompute.
//
// reversePenaltyIfCured(memberId)
//   Called when a contribution transitions to 'cured'.  Re-runs the
//   classifier: full cure → full reversal (NO_CLASSIFICATION path);
//   partial cure → downgrade (warning ← drift), net +50 delta.
//   Delegates to classifyAndPersistExit which handles both cases.
//
// Score delta formula (all figures are positive penalty amounts):
//   delta = previousPenalty - newPenalty
//   +ve delta = improvement (penalty shrank or fully reversed)
//   -ve delta = escalation (penalty grew)
//
// Atomicity: FOR UPDATE on users row serialises concurrent score writes,
// matching the pattern in circleScore.service.ts.
// ============================================================================

import { prisma } from '../../lib/prisma.js';
import { classifyExit } from './classifier.js';
import { NO_CLASSIFICATION } from './types.js';
import type { ClassificationInput } from './types.js';
import { enqueueScoreRecompute } from '../../jobs/scoreRecompute.enqueue.js';
import type { MemberExitType as PrismaMemberExitType } from '@prisma/client';

// ============================================================================
// Repository — hydrate ClassificationInput from DB
// ============================================================================

async function loadClassificationInput(
  memberId: string,
  now: Date,
): Promise<ClassificationInput | null> {
  const row = await prisma.groupMember.findUnique({
    where: { id: memberId },
    include: {
      group: {
        include: {
          rounds: {
            orderBy: { roundNumber: 'asc' },
          },
        },
      },
    },
  });

  if (!row) return null;

  // All contributions for this member in this group (with their round's dueDate)
  const contributions = await prisma.contribution.findMany({
    where: {
      contributorId: row.userId,
      round: { groupId: row.groupId },
    },
    include: { round: { select: { dueDate: true } } },
  });

  // Communication events between this user and this group
  const communications = await prisma.communicationEvent.findMany({
    where: { userId: row.userId, groupId: row.groupId },
    orderBy: { createdAt: 'asc' },
  });

  return {
    member: {
      id: row.id,
      groupId: row.groupId,
      userId: row.userId,
      status: row.status as 'active' | 'removed',
      payoutPosition: row.payoutPosition,
      joinedAt: row.joinedAt,
      leftAt: row.leftAt,
      payoutReceivedAt: row.payoutReceivedAt,
      exitType: row.exitType as import('./types.js').MemberExitType | null,
      exitPenaltyApplied: row.exitPenaltyApplied,
    },
    group: {
      id: row.group.id,
      frequency: row.group.frequency as import('./types.js').GroupFrequency,
      pausedAt: row.group.pausedAt,
    },
    payments: contributions.map((c) => ({
      id: c.id,
      dueDate: c.round.dueDate!,
      paidAt: c.paidAt,
      status: c.status as import('./types.js').ContributionStatus,
      // Use current group.pausedAt as a proxy for historical pause state.
      // Full pause-history tracking is deferred to a future schema migration.
      groupPausedAt: row.group.pausedAt,
    })),
    rounds: row.group.rounds
      .filter((r) => r.dueDate !== null && r.recipientId !== null)
      .map((r) => ({
        id: r.id,
        roundNumber: r.roundNumber,
        recipientId: r.recipientId!,
        dueDate: r.dueDate!,
        status: r.status as 'pending' | 'active' | 'completed' | 'forfeited',
      })),
    communications: communications.map((c) => ({
      id: c.id,
      userId: c.userId,
      groupId: c.groupId,
      type: c.type as import('./types.js').CommunicationType,
      createdAt: c.createdAt,
    })),
    now,
  };
}

// ============================================================================
// classifyAndPersistExit
// ============================================================================

/**
 * Classify a GroupMember's exit behaviour and persist the results
 * transactionally.
 *
 * Handles all three cases:
 *   1. Classification unchanged → no-op (early return).
 *   2. New or escalated classification → negative ScoreEvent delta.
 *   3. Full reversal (NO_CLASSIFICATION + existingPenalty > 0) → positive delta.
 *
 * Partial cure (drift member cures 1 of 2 misses) is handled naturally:
 *   the classifier returns post_payout_warning, and the delta = 80 - 30 = +50.
 */
export async function classifyAndPersistExit(memberId: string): Promise<void> {
  const now = new Date();

  const input = await loadClassificationInput(memberId, now);
  if (!input) {
    console.warn(`[exitClassification] member ${memberId} not found`);
    return;
  }

  const result = classifyExit(input);
  const previousPenalty = input.member.exitPenaltyApplied;
  const previousExitType = input.member.exitType;

  // ---- Case: full reversal (NO_CLASSIFICATION) ----------------------------
  if (result === NO_CLASSIFICATION) {
    if (previousPenalty === 0 && previousExitType === null) {
      return; // already clean — nothing to do
    }

    if (previousPenalty === 0) {
      // exitType was set but no penalty — just clear the type (shouldn't happen normally)
      await prisma.groupMember.update({
        where: { id: memberId },
        data: { exitType: null, exitClassifiedAt: now, exitClassifiedBy: null },
      });
      return;
    }

    // Write the full reversal in one transaction
    await prisma.$transaction(async (tx) => {
      const [lockedUser] = await tx.$queryRaw<Array<{ currentScore: number }>>`
        SELECT "currentScore" FROM "users" WHERE "id" = ${input.member.userId}::uuid FOR UPDATE
      `;
      const scoreBefore = lockedUser?.currentScore ?? 0;
      const delta = previousPenalty; // positive: restoring removed points
      const scoreAfter = Math.max(0, Math.min(1000, scoreBefore + delta));

      await tx.groupMember.update({
        where: { id: memberId },
        data: {
          exitType: null,
          exitClassifiedAt: now,
          exitClassifiedBy: null,
          exitPenaltyApplied: 0,
          exitPenaltyReversibleUntil: null,
        },
      });

      await tx.scoreEvent.create({
        data: {
          userId: input.member.userId,
          delta,
          reason: 'Exit penalty reversed — all missed payments cured',
          bucket: 'commitment',
          scoreBefore,
          scoreAfter,
        },
      });

      await tx.user.update({
        where: { id: input.member.userId },
        data: { currentScore: scoreAfter },
      });

      await tx.auditLog.create({
        data: {
          actorId: null,
          action: 'exit.penalty_reversed',
          entityType: 'GroupMember',
          entityId: memberId,
          metadata: {
            previousExitType,
            previousPenalty,
            delta,
            automatic: true,
          },
        },
      });
    });

    await enqueueScoreRecompute(input.member.userId, {
      priority: 7,
      reason: 'Exit penalty reversed',
    });

    console.log(
      `[exitClassification] reversed penalty ${previousPenalty} for member=${memberId} user=${input.member.userId}`,
    );
    return;
  }

  // ---- Case: classification produced (new, escalated, or downgraded) ------
  const classification = result;
  const newPenalty = classification.penalty;
  const exitTypeChanged = previousExitType !== classification.exitType;
  // delta = previous - new:  positive = improvement, negative = escalation
  const delta = previousPenalty - newPenalty;

  if (!exitTypeChanged && delta === 0) {
    return; // no change — idempotent
  }

  await prisma.$transaction(async (tx) => {
    // Lock user row to prevent TOCTOU race (same pattern as circleScore.service.ts)
    const [lockedUser] = await tx.$queryRaw<Array<{ currentScore: number }>>`
      SELECT "currentScore" FROM "users" WHERE "id" = ${input.member.userId}::uuid FOR UPDATE
    `;
    const scoreBefore = lockedUser?.currentScore ?? 0;
    const scoreAfter = Math.max(0, Math.min(1000, scoreBefore + delta));

    await tx.groupMember.update({
      where: { id: memberId },
      data: {
        exitType: classification.exitType as PrismaMemberExitType,
        exitClassifiedAt: now,
        exitClassifiedBy: null, // automatic
        exitPenaltyApplied: newPenalty,
        exitPenaltyReversibleUntil: classification.reversibleUntil,
      },
    });

    if (delta !== 0) {
      await tx.scoreEvent.create({
        data: {
          userId: input.member.userId,
          delta,
          reason: classification.reason,
          bucket: 'commitment',
          scoreBefore,
          scoreAfter,
        },
      });

      await tx.user.update({
        where: { id: input.member.userId },
        data: { currentScore: scoreAfter },
      });
    }

    if (exitTypeChanged || delta !== 0) {
      await tx.auditLog.create({
        data: {
          actorId: null,
          action: 'exit.classified',
          entityType: 'GroupMember',
          entityId: memberId,
          metadata: {
            previousExitType,
            newExitType: classification.exitType,
            previousPenalty,
            newPenalty,
            delta,
            reason: classification.reason,
            automatic: true,
          },
        },
      });
    }
  });

  await enqueueScoreRecompute(input.member.userId, {
    priority: 7,
    reason: `Exit classified: ${classification.exitType}`,
  });

  console.log(JSON.stringify({
    event: 'exit_classified',
    memberId,
    userId: input.member.userId,
    groupId: input.member.groupId,
    oldExitType: previousExitType,
    newExitType: classification.exitType,
    automaticVsManual: 'automatic',
    penaltyDelta: delta,
    reason: classification.reason,
  }));
}

// ============================================================================
// reversePenaltyIfCured
// ============================================================================

/**
 * Re-run classification for a member after one or more of their missed
 * payments has been cured.  Delegates to classifyAndPersistExit, which:
 *
 *   - Full cure (all misses cured)  → NO_CLASSIFICATION → full reversal, +penalty delta.
 *   - Partial cure (drift→warning) → ExitClassification(warning) → +50 delta.
 *   - No change                    → no-op.
 *
 * Called from the contribution-cured event hook.
 */
export async function reversePenaltyIfCured(memberId: string): Promise<void> {
  await classifyAndPersistExit(memberId);
}
