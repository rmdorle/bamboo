// ============================================================================
// Fix 3 verification — snapshotToResult regenerates nextActions from the
// _nextActionsCtx stored in the snapshot breakdown.
//
// These tests mock the Prisma client and repository to exercise three cases:
//   1. Cache-hit path returns non-empty nextActions when buckets have room.
//   2. Cache-hit path returns empty nextActions for a maxed-out user.
//   3. Fresh-compute path and cache-read path produce equivalent nextActions
//      for the same user / same inputs.
//
// The approach: call computeAndPersistScore twice.
//   - First call: skipCache=true → fresh compute, writes snapshot.
//   - Second call: skipCache=false (default) → cache-hit, reads snapshot.
//   Compare the nextActions arrays from both calls.
// ============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- Mock modules before importing the SUT ----------------------------------

vi.mock('../../../lib/prisma.js', () => {
  const txMock = {
    $queryRaw: vi.fn(),
    scoreSnapshot: { upsert: vi.fn() },
    scoreEvent: { create: vi.fn() },
    user: { update: vi.fn() },
  };
  return {
    prisma: {
      user: {
        findUniqueOrThrow: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      scoreSnapshot: { findFirst: vi.fn() },
      $transaction: vi.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
      _txMock: txMock,
    },
  };
});

vi.mock('../repository.js', () => ({
  fetchScoringInputs: vi.fn(),
}));

import { computeAndPersistScore } from '../circleScore.service.js';
import { prisma } from '../../../lib/prisma.js';
import { fetchScoringInputs } from '../repository.js';
import type { KycLevel } from '../types.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const txMock = (prisma as any)._txMock;

// ---- Shared user meta -------------------------------------------------------
const USER_META = { requiresProbationaryCycle: false, probationUntil: null };

// ---- Helpers ----------------------------------------------------------------

/** A ScoreInput where the user has room to improve in payment and verification buckets. */
function makeImprovableInput() {
  return {
    user: {
      id: 'u2',
      createdAt: new Date('2022-01-01'),
      kycLevel: 0 as KycLevel, // not verified → verification bucket has room
      suspendedAt: null,
    },
    payments: [], // no payments → paymentBehavior has room
    memberships: [
      {
        id: 'm1', groupId: 'g1', payoutPosition: 1, totalPositions: 5,
        status: 'active' as const, joinedAt: new Date('2024-01-01'), leftAt: null,
        exitType: null, payoutReceivedAt: null, cyclesCompleted: 5,
        firstCompletedCycleAt: new Date('2024-06-01'), groupFrequency: 'monthly' as const,
        contributionAmount: 100, isRecurring: false,
      },
    ],
    rounds: [],
    vouches: { received: [], given: [] },
    invites: [],
    organizerStats: null,
    now: new Date('2026-01-01'),
  };
}

/**
 * A ScoreInput with high KYC, many cycles, vouches, and invites — near the
 * maximum possible score.  Uses no payments to keep the shape simple and avoid
 * paymentBehavior calculator edge cases in this suite.
 */
function makeNearMaxInput() {
  return {
    user: {
      id: 'u3',
      createdAt: new Date('2020-01-01'),
      kycLevel: 4 as KycLevel, // fully verified → verification bucket filled
      suspendedAt: null,
    },
    payments: [] as import('../types.js').PaymentInput[],
    memberships: Array.from({ length: 4 }, (_, i) => ({
      id: `m${i}`, groupId: `g${i}`, payoutPosition: 1, totalPositions: 5,
      status: 'active' as const, joinedAt: new Date('2020-01-01'), leftAt: null,
      exitType: null, payoutReceivedAt: null, cyclesCompleted: 12,
      firstCompletedCycleAt: new Date('2021-01-01'), groupFrequency: 'monthly' as const,
      contributionAmount: 100, isRecurring: false,
    })),
    rounds: [],
    vouches: {
      received: Array.from({ length: 5 }, (_, i) => ({
        id: `v${i}`, voucherId: 'x', voucheeId: 'u3', stakeAmount: 200,
        status: 'active' as const, createdAt: new Date('2023-01-01'),
        resolvedAt: null, lastRenewedAt: null, voucherCurrentScore: 850,
      })),
      given: [],
    },
    invites: Array.from({ length: 10 }, (_, i) => ({
      id: `inv${i}`, sentAt: new Date('2023-06-01'),
      acceptedAt: new Date('2023-07-01'), firstCycleCompletedAt: new Date('2024-01-01'),
    })),
    organizerStats: null,
    now: new Date('2026-01-01'),
  };
}

// Capture the breakdown written to the snapshot so the second call can return it.
let capturedBreakdown: unknown = null;
let capturedScore = 0;
let capturedTier = 'silver';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setupMocksForUser(input: any) {
  vi.clearAllMocks();

  vi.mocked(fetchScoringInputs).mockResolvedValue(input);
  vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue(USER_META as never);

  // For the fresh-compute call (skipCache=true), cache check is skipped.
  // For the cache-hit call, return the captured snapshot (evaluated lazily on each call).
  // Cast as never to bypass the complex Prisma return-type check in the mock.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (prisma.scoreSnapshot.findFirst as any).mockImplementation(async () => {
    if (capturedBreakdown === null) return null;
    return {
      score: capturedScore,
      tier: capturedTier,
      paymentBucket: 0,
      commitmentBucket: 0,
      tenureBucket: 0,
      socialBucket: 0,
      verificationBucket: 0,
      breakdown: capturedBreakdown,
      computedAt: new Date(Date.now() - 1000), // 1 second ago — within TTL
      inputsHash: 'test-hash',
    };
  });

  txMock.$queryRaw.mockResolvedValue([{ currentScore: 0 }]);
  txMock.scoreSnapshot.upsert.mockImplementation(async (args: { create?: { breakdown: unknown; score: number; tier: string } }) => {
    // Capture what was written so the second call can return it as the cached snapshot
    if (args.create) {
      capturedBreakdown = args.create.breakdown;
      capturedScore = args.create.score;
      capturedTier = args.create.tier;
    }
    return {};
  });
  txMock.scoreEvent.create.mockResolvedValue({});
  txMock.user.update.mockResolvedValue({});
}

beforeEach(() => {
  capturedBreakdown = null;
  capturedScore = 0;
  capturedTier = 'silver';
});

// ============================================================================
// Tests
// ============================================================================

describe('Fix 3: cache-hit path regenerates nextActions from stored context', () => {
  it('returns non-empty nextActions on cache hit when buckets have room to improve', async () => {
    const input = makeImprovableInput();
    setupMocksForUser(input);

    // First call: fresh compute — writes snapshot with _nextActionsCtx
    const fresh = await computeAndPersistScore('u2', { skipCache: true });
    expect(capturedBreakdown).not.toBeNull();

    // Second call: cache hit — reads snapshot and regenerates nextActions
    const cached = await computeAndPersistScore('u2');

    expect(cached.nextActions.length).toBeGreaterThan(0);
    // Every action must have a non-empty title and description
    for (const action of cached.nextActions) {
      expect(action.title).toBeTruthy();
      expect(action.description).toBeTruthy();
    }

    // Fresh result also has actions
    expect(fresh.nextActions.length).toBeGreaterThan(0);
  });

  it('fresh-compute and cache-hit produce equivalent nextActions arrays', async () => {
    const input = makeImprovableInput();
    setupMocksForUser(input);

    const fresh = await computeAndPersistScore('u2', { skipCache: true });
    const cached = await computeAndPersistScore('u2');

    // Same number of actions
    expect(cached.nextActions.length).toBe(fresh.nextActions.length);

    // Same titles (order matters — generateNextActions is deterministic)
    const freshTitles = fresh.nextActions.map((a) => a.title);
    const cachedTitles = cached.nextActions.map((a) => a.title);
    expect(cachedTitles).toEqual(freshTitles);
  });

  it('fresh-compute and cache-hit agree on nextActions for a near-maxed user', async () => {
    const input = makeNearMaxInput();
    setupMocksForUser(input);

    const fresh = await computeAndPersistScore('u3', { skipCache: true });
    const cached = await computeAndPersistScore('u3');

    // Both paths must agree: same count and same titles
    expect(cached.nextActions.length).toBe(fresh.nextActions.length);
    expect(cached.nextActions.map((a) => a.title)).toEqual(
      fresh.nextActions.map((a) => a.title),
    );
  });

  it('cache-hit skips the write transaction (no new ScoreEvent written)', async () => {
    const input = makeImprovableInput();
    setupMocksForUser(input);

    // Fresh compute: writes snapshot + (maybe) ScoreEvent via txMock
    await computeAndPersistScore('u2', { skipCache: true });
    const txCallsAfterFresh = txMock.scoreSnapshot.upsert.mock.calls.length;
    expect(txCallsAfterFresh).toBe(1);

    // Cache hit: must NOT run the transaction (no snapshot upsert, no score event)
    await computeAndPersistScore('u2');
    expect(txMock.scoreSnapshot.upsert.mock.calls.length).toBe(1); // unchanged
  });
});
