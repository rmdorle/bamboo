import { describe, it, expect } from 'vitest';
import { generateNextActions } from '../calculators/nextActions.js';
import type { BucketResult, ScoreInput, UserInput, MembershipInput, PaymentInput } from '../types.js';

const NOW = new Date('2026-01-01T00:00:00Z');

function makeBucketResult(score: number, maxPossible: number, subMetrics: BucketResult['subMetrics'] = {}): BucketResult {
  return { score, maxPossible, subMetrics };
}

function makeUser(overrides: Partial<UserInput> = {}): UserInput {
  return {
    id: 'user-1',
    createdAt: new Date('2024-01-01'),
    kycLevel: 1,
    suspendedAt: null,
    ...overrides,
  };
}

function makeBaseInput(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    user: makeUser(),
    payments: [],
    memberships: [],
    rounds: [],
    vouches: { received: [], given: [] },
    invites: [],
    organizerStats: null,
    now: NOW,
    ...overrides,
  };
}

/** Buckets where every bucket scores below 50 % of max to trigger suggestions. */
function makeWeakBuckets(): {
  paymentBehavior: BucketResult;
  cycleCommitment: BucketResult;
  tenureDepth: BucketResult;
  socialSignals: BucketResult;
  verification: BucketResult;
} {
  return {
    paymentBehavior: makeBucketResult(200, 500, {
      streak: { score: 0, weight: 0.15, raw: { streakLength: 0 } },
      cureMetrics: { score: 0, weight: 0.25, raw: { everMissed: 0, cured: 0 } },
    }),
    cycleCommitment: makeBucketResult(50, 200, {
      dropoutSeverity: { score: 0, weight: 0.25, raw: {} },
    }),
    tenureDepth: makeBucketResult(20, 150),
    socialSignals: makeBucketResult(10, 100),
    verification: makeBucketResult(5, 50),
  };
}

describe('generateNextActions — title and description fields', () => {
  it('every returned action has a non-empty title string', () => {
    const buckets = makeWeakBuckets();
    const input = makeBaseInput({
      user: makeUser({ kycLevel: 1 }),
    });
    const actions = generateNextActions(buckets, input);

    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(typeof action.title).toBe('string');
      expect(action.title.trim().length).toBeGreaterThan(0);
    }
  });

  it('every returned action has a non-empty description string', () => {
    const buckets = makeWeakBuckets();
    const input = makeBaseInput({
      user: makeUser({ kycLevel: 1 }),
    });
    const actions = generateNextActions(buckets, input);

    for (const action of actions) {
      expect(typeof action.description).toBe('string');
      expect(action.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('returns at most 3 actions', () => {
    const buckets = makeWeakBuckets();
    const input = makeBaseInput({
      user: makeUser({ kycLevel: 1 }),
    });
    const actions = generateNextActions(buckets, input);

    expect(actions.length).toBeLessThanOrEqual(3);
  });

  it('returns empty array when all buckets are at full score', () => {
    const buckets = {
      paymentBehavior: makeBucketResult(500, 500, {
        streak: { score: 75, weight: 0.15, raw: { streakLength: 15 } },
        cureMetrics: { score: 125, weight: 0.25, raw: { everMissed: 0, cured: 0 } },
      }),
      cycleCommitment: makeBucketResult(200, 200, {
        dropoutSeverity: { score: 75, weight: 0.25, raw: {} },
      }),
      tenureDepth: makeBucketResult(150, 150),
      socialSignals: makeBucketResult(100, 100),
      verification: makeBucketResult(50, 50),
    };
    const input = makeBaseInput({
      user: makeUser({ kycLevel: 3 }),
      memberships: [
        {
          id: 'm1',
          groupId: 'g1',
          payoutPosition: 1,
          totalPositions: 5,
          status: 'active',
          joinedAt: new Date('2024-01-01'),
          leftAt: null,
          exitType: null,
          exitClassifiedAt: null,
          payoutReceivedAt: null,
          cyclesCompleted: 5,
          firstCompletedCycleAt: new Date('2024-06-01'),
          groupFrequency: 'monthly',
          contributionAmount: 200,
          isRecurring: false,
        } satisfies MembershipInput,
      ],
      vouches: {
        received: [
          {
            id: 'v1',
            voucherId: 'u2',
            voucheeId: 'user-1',
            stakeAmount: 50,
            status: 'active',
            createdAt: new Date('2025-06-01'),
            resolvedAt: null,
            lastRenewedAt: null,
            voucherCurrentScore: 900,
          },
        ],
        given: [],
      },
      invites: [
        {
          id: 'inv1',
          sentAt: new Date('2025-01-01'),
          acceptedAt: new Date('2025-01-10'),
          firstCycleCompletedAt: new Date('2025-06-01'),
        },
      ],
    });
    const actions = generateNextActions(buckets, input);
    expect(actions.length).toBe(0);
  });

  it('payment action title is "Pay on time" when payment bucket is weak', () => {
    const buckets = makeWeakBuckets();
    const input = makeBaseInput();
    const actions = generateNextActions(buckets, input);
    const paymentAction = actions.find((a) => a.category === 'payment');
    if (paymentAction) {
      expect(paymentAction.title).toBe('Pay on time');
    }
  });

  it('verification action title is "Verify your identity" when kycLevel < 2', () => {
    const buckets = {
      paymentBehavior: makeBucketResult(500, 500, {
        streak: { score: 75, weight: 0.15, raw: { streakLength: 15 } },
        cureMetrics: { score: 125, weight: 0.25, raw: { everMissed: 0, cured: 0 } },
      }),
      cycleCommitment: makeBucketResult(200, 200, {
        dropoutSeverity: { score: 75, weight: 0.25, raw: {} },
      }),
      tenureDepth: makeBucketResult(150, 150),
      socialSignals: makeBucketResult(100, 100),
      verification: makeBucketResult(5, 50),
    };
    const input = makeBaseInput({ user: makeUser({ kycLevel: 1 }) });
    const actions = generateNextActions(buckets, input);
    const verificationAction = actions.find((a) => a.category === 'verification');
    expect(verificationAction).toBeDefined();
    expect(verificationAction!.title).toBe('Verify your identity');
  });
});
