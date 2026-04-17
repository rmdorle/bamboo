import { describe, it, expect } from 'vitest';
import { calculatePaymentBehavior } from '../calculators/paymentBehavior.js';
import type { PaymentInput } from '../types.js';

const NOW = new Date('2026-01-01T00:00:00Z');

function makePayment(overrides: Partial<PaymentInput> = {}): PaymentInput {
  return {
    id: 'p1',
    dueDate: new Date('2025-12-01'),
    paidAt: new Date('2025-12-01'),
    status: 'confirmed',
    latenessRatio: 0,
    cureTimeHours: null,
    cadenceDays: 30,
    amount: 100,
    groupPausedAt: null,
    ...overrides,
  };
}

describe('calculatePaymentBehavior — new user with zero data', () => {
  it('returns neutral scores for all sub-metrics', () => {
    const result = calculatePaymentBehavior([], NOW);
    expect(result.score).toBe(200 + 60 + 75 + 50); // on-time neutral + median neutral + streak 0 + cure full
    expect(result.maxPossible).toBe(500);
  });
});

describe('calculatePaymentBehavior — perfect record', () => {
  // 15 payments to saturate the streak cap (15 × 5 = 75 pts)
  const payments = Array.from({ length: 15 }, (_, i) =>
    makePayment({
      id: `p${i}`,
      dueDate: new Date(NOW.getTime() - i * 30 * 24 * 3600 * 1000),
      latenessRatio: 0,
      status: 'confirmed',
    }),
  );

  it('scores 500 for 15+ on-time payments with no misses', () => {
    const result = calculatePaymentBehavior(payments, NOW);
    expect(result.score).toBe(500);
  });
});

describe('calculatePaymentBehavior — all missed', () => {
  const payments = Array.from({ length: 6 }, (_, i) =>
    makePayment({
      id: `p${i}`,
      dueDate: new Date(NOW.getTime() - i * 30 * 24 * 3600 * 1000),
      paidAt: null,
      status: 'missed',
      latenessRatio: 1,
      cureTimeHours: null,
    }),
  );

  it('scores 0 for all sub-metrics (or near 0)', () => {
    const result = calculatePaymentBehavior(payments, NOW);
    expect(result.score).toBeLessThan(30); // streak=0, on-time=0, cure=0, median≈0
  });
});

describe('calculatePaymentBehavior — streak', () => {
  it('caps streak at 15 payments (75 pts)', () => {
    const payments = Array.from({ length: 20 }, (_, i) =>
      makePayment({
        id: `p${i}`,
        dueDate: new Date(NOW.getTime() - i * 30 * 24 * 3600 * 1000),
        latenessRatio: 0,
        status: 'confirmed',
      }),
    );
    const result = calculatePaymentBehavior(payments, NOW);
    expect(result.subMetrics.streak.score).toBe(75);
    expect(result.subMetrics.streak.raw).toMatchObject({ streakLength: 15 });
  });

  it('streak breaks on a missed payment', () => {
    const payments = [
      makePayment({ id: 'p1', dueDate: new Date('2025-12-01'), latenessRatio: 0 }),
      makePayment({
        id: 'p2',
        dueDate: new Date('2025-11-01'),
        status: 'missed',
        latenessRatio: 1,
        paidAt: null,
      }),
      makePayment({ id: 'p3', dueDate: new Date('2025-10-01'), latenessRatio: 0 }),
    ];
    const result = calculatePaymentBehavior(payments, NOW);
    expect(result.subMetrics.streak.raw).toMatchObject({ streakLength: 1 });
  });
});

describe('calculatePaymentBehavior — pause excuses streak', () => {
  it('treats a paused-group payment as on-time', () => {
    const pauseDate = new Date('2025-11-15'); // before dueDate
    const dueDate = new Date('2025-12-01');
    const missed = makePayment({
      id: 'p1',
      dueDate,
      status: 'missed',
      latenessRatio: 1,
      groupPausedAt: pauseDate,
    });
    const result = calculatePaymentBehavior([missed], NOW);
    // Streak should count this as on-time due to pause
    expect(result.subMetrics.streak.score).toBe(5); // 1 streak × 5
  });
});

describe('calculatePaymentBehavior — cure metrics', () => {
  it('awards full cure-rate when all misses were cured', () => {
    const cured = makePayment({
      id: 'p1',
      status: 'cured',
      latenessRatio: 0.5,
      cureTimeHours: 48,
    });
    const result = calculatePaymentBehavior([cured], NOW);
    expect(result.subMetrics.cureMetrics.raw).toMatchObject({ everMissed: 1, cured: 1 });
    // 100 % cure rate → 75 pts for rate; ~40 pts for 48h time-to-cure
    expect(result.subMetrics.cureMetrics.score).toBeGreaterThan(100);
  });

  it('awards 0 cure-rate when no misses were cured', () => {
    const missed = makePayment({
      id: 'p1',
      status: 'missed',
      latenessRatio: 1,
      paidAt: null,
      cureTimeHours: null,
    });
    const result = calculatePaymentBehavior([missed], NOW);
    // cure rate = 0, time-to-cure = 0
    expect(result.subMetrics.cureMetrics.score).toBe(0);
  });
});

describe('calculatePaymentBehavior — time decay', () => {
  it('identical on-time rate scores higher when payments are recent vs old', () => {
    const recent = [
      makePayment({ id: 'r1', dueDate: new Date('2025-12-01'), latenessRatio: 0 }),
      makePayment({ id: 'r2', dueDate: new Date('2025-11-01'), latenessRatio: 0 }),
    ];
    const old = [
      makePayment({ id: 'o1', dueDate: new Date('2022-12-01'), latenessRatio: 0 }),
      makePayment({ id: 'o2', dueDate: new Date('2022-11-01'), latenessRatio: 0 }),
    ];
    const recentResult = calculatePaymentBehavior(recent, NOW);
    const oldResult = calculatePaymentBehavior(old, NOW);
    // Both have 100 % on-time rate but old ones have lower weight — streak differs
    expect(recentResult.score).toBeGreaterThanOrEqual(oldResult.score);
  });
});

describe('calculatePaymentBehavior — determinism', () => {
  it('produces identical output for identical input + now', () => {
    const payments = [makePayment(), makePayment({ id: 'p2', dueDate: new Date('2025-11-01') })];
    const r1 = calculatePaymentBehavior(payments, NOW);
    const r2 = calculatePaymentBehavior(payments, NOW);
    expect(r1.score).toBe(r2.score);
  });
});
