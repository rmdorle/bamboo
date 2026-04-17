import { describe, it, expect } from 'vitest';
import { calculateTenureDepth } from '../calculators/tenureDepth.js';
import type { MembershipInput, PaymentInput } from '../types.js';

const NOW = new Date('2026-01-01T00:00:00Z');

function makeMembership(overrides: Partial<MembershipInput> = {}): MembershipInput {
  return {
    id: 'm1',
    groupId: 'g1',
    payoutPosition: 4,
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

function makePayment(
  dueDate: Date,
  status: PaymentInput['status'] = 'confirmed',
): PaymentInput {
  return {
    id: `p-${dueDate.toISOString()}`,
    dueDate,
    paidAt: dueDate,
    status,
    latenessRatio: 0,
    cureTimeHours: null,
    cadenceDays: 30,
    amount: 100,
    groupPausedAt: null,
  };
}

describe('calculateTenureDepth — zero data', () => {
  it('returns 0 for all sub-metrics when no memberships or payments exist', () => {
    const result = calculateTenureDepth([], [], NOW);
    expect(result.score).toBe(0);
    expect(result.maxPossible).toBe(150);
  });
});

describe('calculateTenureDepth — cycles lifetime (log scale)', () => {
  it('scores 0 for 0 completed cycles', () => {
    const m = makeMembership({ cyclesCompleted: 0 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.cyclesLifetime.score).toBe(0);
  });

  it('scores ~18 for 3 cycles', () => {
    const m = makeMembership({ cyclesCompleted: 3 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.cyclesLifetime.score).toBeCloseTo(
      Math.round(Math.log10(4) * 30),
      0,
    );
  });

  it('caps at 60', () => {
    const m = makeMembership({ cyclesCompleted: 1000 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.cyclesLifetime.score).toBe(60);
  });
});

describe('calculateTenureDepth — largest cycle', () => {
  it('scores 0 when no completed cycles', () => {
    const m = makeMembership({ cyclesCompleted: 0, contributionAmount: 5000 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.largestCycle.score).toBe(0);
  });

  it('applies correct tier for $100 completed cycle', () => {
    // $100 falls in the $50-$200 bracket → 20 pts
    const m = makeMembership({ cyclesCompleted: 1, contributionAmount: 100 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.largestCycle.score).toBe(20);
  });

  it('awards 45 for $1000+ cycle', () => {
    const m = makeMembership({ cyclesCompleted: 1, contributionAmount: 1500 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.largestCycle.score).toBe(45);
  });
});

describe('calculateTenureDepth — late position', () => {
  it('detects last-third position correctly', () => {
    // totalPositions=6, last third = positions 5,6 (ceil(6/3)=2)
    const lateM = makeMembership({ payoutPosition: 5, totalPositions: 6, cyclesCompleted: 2 });
    const earlyM = makeMembership({
      id: 'm2',
      groupId: 'g2',
      payoutPosition: 1,
      totalPositions: 6,
      cyclesCompleted: 2,
    });
    const lateResult = calculateTenureDepth([lateM], [], NOW);
    const earlyResult = calculateTenureDepth([earlyM], [], NOW);
    expect(lateResult.subMetrics.latePositionCycles.score).toBeGreaterThan(
      earlyResult.subMetrics.latePositionCycles.score,
    );
  });

  it('caps at 30', () => {
    const m = makeMembership({ payoutPosition: 6, totalPositions: 6, cyclesCompleted: 100 });
    const result = calculateTenureDepth([m], [], NOW);
    expect(result.subMetrics.latePositionCycles.score).toBe(30);
  });
});

describe('calculateTenureDepth — rolling activity', () => {
  it('scores 0 with no recent payments', () => {
    const result = calculateTenureDepth([], [], NOW);
    expect(result.subMetrics.rollingActivity.score).toBe(0);
  });

  it('scores 4 for old payments with nothing in last 90 days', () => {
    const oldPayment = makePayment(new Date('2025-04-01')); // >90 days ago
    const result = calculateTenureDepth([], [oldPayment], NOW);
    expect(result.subMetrics.rollingActivity.score).toBe(4);
  });

  it('scores at least 8 for recent activity', () => {
    const recent = makePayment(new Date('2025-12-15'));
    const result = calculateTenureDepth([], [recent], NOW);
    expect(result.subMetrics.rollingActivity.score).toBeGreaterThanOrEqual(8);
  });
});
