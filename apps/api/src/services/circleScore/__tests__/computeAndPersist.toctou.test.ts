// ============================================================================
// TOCTOU fix verification — computeAndPersistScore reads previousScore
// inside the transaction with FOR UPDATE, not from the outer userMeta fetch.
//
// This test suite mocks the Prisma client to verify:
//   1. The outer userMeta fetch does NOT select currentScore.
//   2. A $queryRaw call with FOR UPDATE is made inside the transaction
//      to lock and read the user row.
//   3. The ScoreEvent.scoreBefore matches the locked value, not any stale
//      value that might have been present in userMeta.
//
// Full concurrency correctness (two real transactions racing) requires an
// integration test with a real Postgres connection — document that gap below.
//
// Integration test scenarios to add when the test DB is available:
//   A. Two concurrent computeAndPersistScore calls for the same user start
//      simultaneously. Assert: final User.currentScore equals the LAST
//      committed result, and ScoreEvent.scoreBefore of the second call equals
//      the score committed by the first call (not the original starting score).
//   B. Ten concurrent computes for the same user. Assert: no ScoreEvent has
//      a delta that doesn't match (scoreAfter - scoreBefore) for its row.
//   C. Concurrent computes for DIFFERENT users. Assert: they complete without
//      blocking each other (FOR UPDATE only locks per-row).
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

// Access the transaction mock through the module's internal reference
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const txMock = (prisma as any)._txMock;

const BASE_INPUT = {
  user: { id: 'u1', createdAt: new Date('2023-01-01'), kycLevel: 2 as import('../types.js').KycLevel, suspendedAt: null },
  payments: [],
  memberships: [{ id: 'm1', groupId: 'g1', payoutPosition: 1, totalPositions: 5,
    status: 'active' as const, joinedAt: new Date('2024-01-01'), leftAt: null,
    exitType: null, exitClassifiedAt: null, payoutReceivedAt: null, cyclesCompleted: 3,
    firstCompletedCycleAt: new Date('2024-06-01'), groupFrequency: 'monthly' as const,
    contributionAmount: 100, isRecurring: false }],
  rounds: [], vouches: { received: [], given: [] }, invites: [],
  organizerStats: null,
  now: new Date('2026-01-01'),
};

beforeEach(() => {
  vi.clearAllMocks(); // reset call counts on the shared txMock instance
  vi.mocked(fetchScoringInputs).mockResolvedValue(BASE_INPUT);

  // Outer userMeta fetch — intentionally does NOT include currentScore
  vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
    requiresProbationaryCycle: false,
    probationUntil: null,
  } as never);

  // Cache miss — force a fresh compute
  vi.mocked(prisma.scoreSnapshot.findFirst).mockResolvedValue(null);

  // FOR UPDATE inside the transaction returns currentScore = 500
  txMock.$queryRaw.mockResolvedValue([{ currentScore: 500 }]);
  txMock.scoreSnapshot.upsert.mockResolvedValue({});
  txMock.scoreEvent.create.mockResolvedValue({});
  txMock.user.update.mockResolvedValue({});
});

describe('H-6: previousScore is read inside the transaction via FOR UPDATE', () => {
  it('outer userMeta fetch does not select currentScore', async () => {
    await computeAndPersistScore('u1', { skipCache: true });

    const outerFindCall = vi.mocked(prisma.user.findUniqueOrThrow).mock.calls[0];
    const selectArg = (outerFindCall[0] as { select: Record<string, boolean> }).select;

    // currentScore must NOT be in the outer select
    expect(selectArg).not.toHaveProperty('currentScore');
    // But probation fields must still be present
    expect(selectArg).toHaveProperty('requiresProbationaryCycle');
    expect(selectArg).toHaveProperty('probationUntil');
  });

  it('a $queryRaw call is made INSIDE the transaction to lock the user row', async () => {
    await computeAndPersistScore('u1', { skipCache: true });

    expect(txMock.$queryRaw).toHaveBeenCalledOnce();

    // The tagged template should reference the userId
    const callArgs = txMock.$queryRaw.mock.calls[0];
    const interpolatedValues = callArgs.slice(1);
    expect(interpolatedValues).toContain('u1');
  });

  it('scoreBefore in the ScoreEvent matches the locked currentScore (500), not a stale outer read', async () => {
    // The locked DB value is 500. If the bug were present and currentScore
    // were read from userMeta (which we've deliberately not set), scoreBefore
    // would be 0 or undefined. With the fix it must be 500.
    await computeAndPersistScore('u1', { skipCache: true, forceEmitEvent: true });

    const createCall = txMock.scoreEvent.create.mock.calls[0];
    const eventData = (createCall[0] as { data: { scoreBefore: number } }).data;

    expect(eventData.scoreBefore).toBe(500);
  });

  it('delta in the ScoreEvent equals (computedScore − lockedPreviousScore)', async () => {
    await computeAndPersistScore('u1', { skipCache: true, forceEmitEvent: true });

    const createCall = txMock.scoreEvent.create.mock.calls[0];
    const eventData = (createCall[0] as { data: { scoreBefore: number; scoreAfter: number; delta: number } }).data;

    expect(eventData.delta).toBe(eventData.scoreAfter - eventData.scoreBefore);
  });

  it('User.currentScore is updated inside the same transaction (atomicity check)', async () => {
    await computeAndPersistScore('u1', { skipCache: true, forceEmitEvent: true });

    // Both the ScoreEvent write and the User update must go through txMock,
    // not through the outer prisma client.
    expect(txMock.scoreEvent.create).toHaveBeenCalled();
    expect(txMock.user.update).toHaveBeenCalled();

    // Outer prisma.user.update must NOT be called (everything goes through tx)
    expect(vi.mocked(prisma.user).update).not.toHaveBeenCalled();
  });
});
