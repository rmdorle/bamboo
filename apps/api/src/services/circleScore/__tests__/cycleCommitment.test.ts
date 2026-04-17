import { describe, it, expect } from 'vitest';
import { calculateCycleCommitment } from '../calculators/cycleCommitment.js';
import type { MembershipInput } from '../types.js';

const NOW = new Date('2026-01-01T00:00:00Z');

function makeMembership(overrides: Partial<MembershipInput> = {}): MembershipInput {
  return {
    id: 'm1',
    groupId: 'g1',
    payoutPosition: 3,
    totalPositions: 6,
    status: 'active',
    joinedAt: new Date('2025-01-01'),
    leftAt: null,
    exitType: null,
    exitClassifiedAt: null,
    payoutReceivedAt: null,
    cyclesCompleted: 1,
    firstCompletedCycleAt: new Date('2025-06-01'),
    groupFrequency: 'monthly',
    contributionAmount: 100,
    isRecurring: false,
    ...overrides,
  };
}

describe('calculateCycleCommitment — new user with zero data', () => {
  it('returns neutral baseline when no memberships exist', () => {
    const result = calculateCycleCommitment([], NOW);
    // postPayout = 70 (neutral), weighted = 0, dropout = 40 (no exits)
    expect(result.score).toBe(70 + 0 + 40);
    expect(result.maxPossible).toBe(200);
  });
});

describe('calculateCycleCommitment — post-payout completion rate', () => {
  it('scores 70 neutral when no payout has been received', () => {
    const m = makeMembership({ payoutReceivedAt: null });
    const result = calculateCycleCommitment([m], NOW);
    expect(result.subMetrics.postPayoutCompletion.raw).toMatchObject({ withPayout: 0 });
    expect(result.subMetrics.postPayoutCompletion.score).toBe(70);
  });

  it('scores 100 when all payout members stayed active', () => {
    const m = makeMembership({ payoutReceivedAt: new Date('2025-06-01'), status: 'active' });
    const result = calculateCycleCommitment([m], NOW);
    expect(result.subMetrics.postPayoutCompletion.score).toBe(100);
  });

  it('scores 50 when half of payout members ghosted', () => {
    const stayed = makeMembership({
      id: 'm1',
      payoutReceivedAt: new Date('2025-06-01'),
      status: 'active',
    });
    const ghosted = makeMembership({
      id: 'm2',
      groupId: 'g2',
      payoutReceivedAt: new Date('2025-06-01'),
      status: 'removed',
      exitType: 'post_payout_ghost',
      leftAt: new Date('2025-07-01'),
    });
    const result = calculateCycleCommitment([stayed, ghosted], NOW);
    expect(result.subMetrics.postPayoutCompletion.score).toBe(50);
  });
});

describe('calculateCycleCommitment — dropout severity', () => {
  it('awards full 40 pts with no exits', () => {
    const result = calculateCycleCommitment([makeMembership()], NOW);
    expect(result.subMetrics.dropoutSeverity.score).toBe(40);
  });

  it('penalizes post_payout_ghost heavily', () => {
    const m = makeMembership({
      status: 'removed',
      exitType: 'post_payout_ghost',
      leftAt: new Date('2025-12-01'), // recent — full weight
      payoutReceivedAt: new Date('2025-11-01'),
    });
    const result = calculateCycleCommitment([m], NOW);
    // rawPenalty = 200 * ~1 (recent) → score = max(0, 40 - 20) = 20
    expect(result.subMetrics.dropoutSeverity.score).toBeLessThan(25);
  });

  it('decays old dropouts to near-0 penalty', () => {
    const old = makeMembership({
      status: 'removed',
      exitType: 'post_payout_ghost',
      leftAt: new Date('2024-01-15'), // ~24 months ago
      payoutReceivedAt: new Date('2024-01-01'),
    });
    const recent = makeMembership({
      status: 'removed',
      exitType: 'post_payout_ghost',
      leftAt: new Date('2025-12-15'), // recent
      payoutReceivedAt: new Date('2025-12-01'),
    });
    const oldResult = calculateCycleCommitment([old], NOW);
    const recentResult = calculateCycleCommitment([recent], NOW);
    expect(oldResult.subMetrics.dropoutSeverity.score).toBeGreaterThan(
      recentResult.subMetrics.dropoutSeverity.score,
    );
  });
});

describe('calculateCycleCommitment — weighted cycles', () => {
  it('scores more for weekly groups than monthly (same cycles)', () => {
    const weekly = makeMembership({ groupFrequency: 'weekly', cyclesCompleted: 5 });
    const monthly = makeMembership({ groupFrequency: 'monthly', cyclesCompleted: 5 });
    const weeklyResult = calculateCycleCommitment([weekly], NOW);
    const monthlyResult = calculateCycleCommitment([monthly], NOW);
    expect(weeklyResult.subMetrics.weightedCycles.score).toBeGreaterThan(
      monthlyResult.subMetrics.weightedCycles.score,
    );
  });

  it('sqrt dampens large contribution amounts', () => {
    const big = makeMembership({ contributionAmount: 10000, cyclesCompleted: 1 });
    const small = makeMembership({ contributionAmount: 100, cyclesCompleted: 1 });
    const bigResult = calculateCycleCommitment([big], NOW);
    const smallResult = calculateCycleCommitment([small], NOW);
    // Big should score more but not 100× more
    expect(bigResult.subMetrics.weightedCycles.score).toBeGreaterThan(
      smallResult.subMetrics.weightedCycles.score,
    );
    expect(bigResult.subMetrics.weightedCycles.score).toBeLessThan(
      smallResult.subMetrics.weightedCycles.score * 20, // less than 20× (sqrt dampening)
    );
  });
});

describe('calculateCycleCommitment — determinism', () => {
  it('returns same score for same input', () => {
    const m = makeMembership({ payoutReceivedAt: new Date('2025-06-01') });
    expect(calculateCycleCommitment([m], NOW).score).toBe(
      calculateCycleCommitment([m], NOW).score,
    );
  });
});
