// ============================================================================
// Circle Score — orchestration service
//
// Two exported entry points:
//
//   calculateCircleScore(input)
//     Pure function. No DB access, no side effects. Accepts a ScoreInput
//     and returns a ScoreResult.  Fully unit-testable.
//
//   computeAndPersistScore(userId, options?)
//     Hydrates input from DB, calls the pure function, writes ScoreSnapshot
//     and (if score changed) ScoreEvent + User.currentScore update inside a
//     single Prisma transaction.
// ============================================================================

import { createHash } from 'crypto';
import { prisma } from '../../lib/prisma.js';
import type { ScoreInput, ScoreResult } from './types.js';
import { tierFromScore } from './tierFromScore.js';
import { calculatePaymentBehavior } from './calculators/paymentBehavior.js';
import { calculateCycleCommitment } from './calculators/cycleCommitment.js';
import { calculateTenureDepth } from './calculators/tenureDepth.js';
import { calculateSocialSignals } from './calculators/socialSignals.js';
import { calculateVerification } from './calculators/verification.js';
import { generateNextActions } from './calculators/nextActions.js';
import { fetchScoringInputs } from './repository.js';
import { daysAgo } from './timeDecay.js';
import { COLD_START_SCORE } from '../../lib/circleScore/tiers.js';

/** One hour — snapshots older than this are considered stale. */
const SNAPSHOT_TTL_MS = 60 * 60 * 1000;

// ============================================================================
// Pure calculation
// ============================================================================

/**
 * Calculate a Circle Score from a pre-hydrated ScoreInput.
 * Never reads from the DB.  Never calls `new Date()`.
 */
export function calculateCircleScore(input: ScoreInput): ScoreResult {
  const paymentBehavior = calculatePaymentBehavior(input.payments, input.now);
  const cycleCommitment = calculateCycleCommitment(input.memberships, input.now);
  const tenureDepth = calculateTenureDepth(input.memberships, input.payments, input.now);
  const socialSignals = calculateSocialSignals(
    input.vouches.received,
    input.vouches.given,
    input.invites,
    input.organizerStats,
    input.now,
  );
  const verification = calculateVerification(input.user);

  const rawScore =
    paymentBehavior.score +
    cycleCommitment.score +
    tenureDepth.score +
    socialSignals.score +
    verification.score;

  // Cold-start: new users with no completed cycles always score 600 (silver)
  // regardless of the raw computation.  Probation is a SEPARATE gate (not here).
  const daysSinceCreation = daysAgo(input.user.createdAt, input.now);
  const hasCompletedAnyCycle = input.memberships.some((m) => m.cyclesCompleted > 0);
  const adjustedScore =
    daysSinceCreation < 30 && !hasCompletedAnyCycle ? COLD_START_SCORE : rawScore;

  const finalScore = Math.max(0, Math.min(1000, Math.round(adjustedScore)));
  const tier = tierFromScore(finalScore);

  // Flags
  const flags: string[] = [];
  if (daysSinceCreation < 30) flags.push('new_user');
  if (input.payments.length === 0) flags.push('insufficient_data');
  if (input.user.suspendedAt !== null) flags.push('suspended');

  const buckets = {
    paymentBehavior,
    cycleCommitment,
    tenureDepth,
    socialSignals,
    verification,
  };

  const nextActions = generateNextActions(buckets, input);

  return {
    score: finalScore,
    tier,
    buckets,
    nextActions,
    metadata: {
      computedAt: input.now,
      probationActive: false, // hydrated by computeAndPersistScore from User row
      flags,
    },
  };
}

// ============================================================================
// Inputs hash
// ============================================================================

/**
 * Deterministic SHA-256 of the scoring inputs, excluding `now`.
 * The hash is stable across multiple calls with the same data, so the
 * snapshot cache can detect a no-op recomputation.
 */
function computeInputsHash(input: Omit<ScoreInput, 'now'>): string {
  const serialised = JSON.stringify(input, (_key, value) => {
    if (value instanceof Date) return value.toISOString();
    return value;
  });
  return createHash('sha256').update(serialised).digest('hex').slice(0, 32);
}

// ============================================================================
// Persistent computation
// ============================================================================

export interface ComputeOptions {
  /** Skip the snapshot cache and always recompute from source. Default false. */
  skipCache?: boolean;
  /** If true, emit a ScoreEvent even for zero-delta recomputations. Default false. */
  forceEmitEvent?: boolean;
  /** Reason string for ScoreEvent.reason. Defaults to 'Scheduled recomputation'. */
  reason?: string;
}

/**
 * Hydrate scoring inputs, compute score, persist results transactionally.
 *
 * Returns the ScoreResult.  The `metadata.probationActive` field is populated
 * here from the live User row (not derivable inside the pure calculator).
 *
 * Transaction guarantee: ScoreEvent and User.currentScore updates are written
 * atomically.  If either write fails the entire transaction rolls back so the
 * append-only ScoreEvent ledger stays consistent.
 */
export async function computeAndPersistScore(
  userId: string,
  options: ComputeOptions = {},
): Promise<ScoreResult> {
  const now = new Date();
  const reason = options.reason ?? 'Scheduled recomputation';

  // ---- Hydrate inputs --------------------------------------------------------
  const input = await fetchScoringInputs(userId, now);

  // Fetch probation flags from the User row. currentScore is intentionally
  // NOT read here — it is read inside the transaction with FOR UPDATE to
  // prevent a TOCTOU race where two concurrent computes both see the same
  // previousScore and produce ScoreEvents with incorrect deltas.
  const userMeta = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      requiresProbationaryCycle: true,
      probationUntil: true,
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { now: _now, ...inputWithoutNow } = input;
  const inputsHash = computeInputsHash(inputWithoutNow);

  // ---- Cache check -----------------------------------------------------------
  if (!options.skipCache) {
    const existing = await prisma.scoreSnapshot.findFirst({
      where: { userId, inputsHash },
      orderBy: { computedAt: 'desc' },
    });

    if (existing && now.getTime() - existing.computedAt.getTime() < SNAPSHOT_TTL_MS) {
      // Snapshot is fresh and inputs haven't changed — return cached result
      const cached = snapshotToResult(existing, userMeta, now);
      return cached;
    }
  }

  // ---- Compute ---------------------------------------------------------------
  const result = calculateCircleScore(input);

  // Populate probation from DB (can't be derived inside the pure function)
  const probationActive =
    userMeta.requiresProbationaryCycle ||
    (userMeta.probationUntil !== null && userMeta.probationUntil > now);

  result.metadata.probationActive = probationActive;

  // Capture the minimal context needed to regenerate next actions from a
  // cached snapshot without an extra DB read.
  const nextActionsCtx: NextActionsContext = {
    totalCycles: input.memberships.reduce((s, m) => s + m.cyclesCompleted, 0),
    activeVouchesReceived: input.vouches.received.filter((v) => v.status === 'active').length,
    inviteCount: input.invites.length,
    kycLevel: input.user.kycLevel,
  };

  // ---- Persist (single transaction) ------------------------------------------
  //
  // previousScore is read INSIDE the transaction using SELECT FOR UPDATE so
  // that concurrent computations for the same user serialize correctly.
  // Without FOR UPDATE, two concurrent calls could both read the same stale
  // previousScore, producing ScoreEvents whose deltas don't add up.
  //
  // FOR UPDATE locks this user's row for the duration of the transaction
  // (milliseconds), which is acceptable because concurrent score computes
  // for the same user are rare and brief.
  await prisma.$transaction(async (tx) => {
    // Lock user row and read the authoritative current score atomically.
    const [lockedUser] = await tx.$queryRaw<Array<{ currentScore: number }>>`
      SELECT "currentScore" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE
    `;
    const previousScore = lockedUser?.currentScore ?? 0;
    const delta = result.score - previousScore;

    // Upsert snapshot — (userId, inputsHash) unique index prevents duplicates
    await tx.scoreSnapshot.upsert({
      where: {
        userId_inputsHash: { userId, inputsHash },
      },
      update: {
        computedAt: now,
        score: result.score,
        tier: result.tier,
        paymentBucket: result.buckets.paymentBehavior.score,
        commitmentBucket: result.buckets.cycleCommitment.score,
        tenureBucket: result.buckets.tenureDepth.score,
        socialBucket: result.buckets.socialSignals.score,
        verificationBucket: result.buckets.verification.score,
        breakdown: JSON.parse(JSON.stringify({ ...result.buckets, _nextActionsCtx: nextActionsCtx })),
      },
      create: {
        userId,
        inputsHash,
        computedAt: now,
        score: result.score,
        tier: result.tier,
        paymentBucket: result.buckets.paymentBehavior.score,
        commitmentBucket: result.buckets.cycleCommitment.score,
        tenureBucket: result.buckets.tenureDepth.score,
        socialBucket: result.buckets.socialSignals.score,
        verificationBucket: result.buckets.verification.score,
        breakdown: JSON.parse(JSON.stringify({ ...result.buckets, _nextActionsCtx: nextActionsCtx })),
      },
    });

    // Emit ScoreEvent only when score changed (or forceEmitEvent)
    if (delta !== 0 || options.forceEmitEvent) {
      // Determine dominant bucket (the one that contributed the most absolute change)
      const dominantBucket = pickDominantBucket(result);

      await tx.scoreEvent.create({
        data: {
          userId,
          delta,
          reason,
          bucket: dominantBucket,
          scoreBefore: previousScore,
          scoreAfter: result.score,
        },
      });

      // Update User authoritative score + tier in the same transaction
      await tx.user.update({
        where: { id: userId },
        data: { currentScore: result.score, tier: result.tier },
      });
    }
  });

  return result;
}

// ============================================================================
// Private helpers
// ============================================================================

/**
 * Minimal context stored alongside bucket data so cache-hit reads can
 * regenerate next actions without a DB round-trip.
 *
 * These are the only fields from ScoreInput that generateNextActions touches
 * beyond the bucket breakdown itself (which is already in the snapshot).
 */
interface NextActionsContext {
  /** Sum of cyclesCompleted across all memberships. */
  totalCycles: number;
  /** Count of vouches with status='active' received by this user. */
  activeVouchesReceived: number;
  /** Total number of invites sent. */
  inviteCount: number;
  /** User's KYC level at compute time. */
  kycLevel: number;
}

/**
 * Reconstruct the minimal portion of ScoreInput needed by generateNextActions
 * from stored context. The fake arrays have the right lengths and values so
 * the generator's reduce/filter/length operations produce correct results.
 */
function buildInputForNextActions(ctx: NextActionsContext): Parameters<typeof generateNextActions>[1] {
  return {
    user: {
      id: '',
      createdAt: new Date(0),
      kycLevel: ctx.kycLevel as import('./types.js').KycLevel,
      suspendedAt: null,
    },
    payments: [],
    memberships: ctx.totalCycles > 0
      ? [{
          id: 'm0', groupId: 'g0', payoutPosition: 0, totalPositions: 1,
          status: 'active' as const, joinedAt: new Date(0), leftAt: null,
          exitType: null, exitClassifiedAt: null, payoutReceivedAt: null,
          cyclesCompleted: ctx.totalCycles,
          firstCompletedCycleAt: null,
          groupFrequency: 'monthly' as const,
          contributionAmount: 0, isRecurring: false,
        }]
      : [],
    rounds: [],
    vouches: {
      received: Array.from({ length: ctx.activeVouchesReceived }, (_, i) => ({
        id: `v${i}`, voucherId: 'x', voucheeId: 'x', stakeAmount: 0,
        status: 'active' as const, createdAt: new Date(0),
        resolvedAt: null, lastRenewedAt: null, voucherCurrentScore: 600,
      })),
      given: [],
    },
    invites: Array.from({ length: ctx.inviteCount }, (_, i) => ({
      id: `inv${i}`, sentAt: new Date(0),
      acceptedAt: null, firstCycleCompletedAt: null,
    })),
    organizerStats: null,
    now: new Date(0),
  };
}

function snapshotToResult(
  snapshot: {
    score: number;
    tier: string;
    paymentBucket: number;
    commitmentBucket: number;
    tenureBucket: number;
    socialBucket: number;
    verificationBucket: number;
    breakdown: unknown;
    computedAt: Date;
  },
  userMeta: { requiresProbationaryCycle: boolean; probationUntil: Date | null },
  now: Date,
): ScoreResult {
  const probationActive =
    userMeta.requiresProbationaryCycle ||
    (userMeta.probationUntil !== null && userMeta.probationUntil > now);

  const breakdown = snapshot.breakdown as Record<string, unknown>;

  const buckets: ScoreResult['buckets'] = {
    paymentBehavior: (breakdown.paymentBehavior as ScoreResult['buckets']['paymentBehavior']) ?? {
      score: snapshot.paymentBucket,
      maxPossible: 500,
      subMetrics: {},
    },
    cycleCommitment: (breakdown.cycleCommitment as ScoreResult['buckets']['cycleCommitment']) ?? {
      score: snapshot.commitmentBucket,
      maxPossible: 200,
      subMetrics: {},
    },
    tenureDepth: (breakdown.tenureDepth as ScoreResult['buckets']['tenureDepth']) ?? {
      score: snapshot.tenureBucket,
      maxPossible: 150,
      subMetrics: {},
    },
    socialSignals: (breakdown.socialSignals as ScoreResult['buckets']['socialSignals']) ?? {
      score: snapshot.socialBucket,
      maxPossible: 100,
      subMetrics: {},
    },
    verification: (breakdown.verification as ScoreResult['buckets']['verification']) ?? {
      score: snapshot.verificationBucket,
      maxPossible: 50,
      subMetrics: {},
    },
  };

  const ctx = (breakdown._nextActionsCtx ?? null) as NextActionsContext | null;
  const nextActions = ctx
    ? generateNextActions(buckets, buildInputForNextActions(ctx))
    : []; // snapshot pre-dates this feature; old snapshots expire within 1h

  return {
    score: snapshot.score,
    tier: snapshot.tier as ScoreResult['tier'],
    buckets,
    nextActions,
    metadata: {
      computedAt: snapshot.computedAt,
      probationActive,
      flags: [],
    },
  };
}

import type { ScoreBucket } from '@prisma/client';

/** Pick the ScoreBucket enum value for the bucket that scored highest. */
function pickDominantBucket(result: ScoreResult): ScoreBucket {
  const bucketScores: Array<{ bucket: ScoreBucket; score: number }> = [
    { bucket: 'payment', score: result.buckets.paymentBehavior.score },
    { bucket: 'commitment', score: result.buckets.cycleCommitment.score },
    { bucket: 'tenure', score: result.buckets.tenureDepth.score },
    { bucket: 'social', score: result.buckets.socialSignals.score },
    { bucket: 'verification', score: result.buckets.verification.score },
  ];
  return bucketScores.sort((a, b) => b.score - a.score)[0].bucket;
}
