import { describe, it, expect } from 'vitest';
import { calculateVerification, kycLevelFromStatus } from '../calculators/verification.js';
import type { UserInput } from '../types.js';

function makeUser(overrides: Partial<UserInput> = {}): UserInput {
  return {
    id: 'u1',
    createdAt: new Date('2024-01-01'),
    kycLevel: 1,
    suspendedAt: null,
    ...overrides,
  };
}

describe('kycLevelFromStatus', () => {
  it('maps unverified → L1', () => {
    expect(kycLevelFromStatus('unverified', null)).toBe(1);
  });

  it('maps pending → L1', () => {
    expect(kycLevelFromStatus('pending', null)).toBe(1);
  });

  it('maps rejected → L0', () => {
    expect(kycLevelFromStatus('rejected', null)).toBe(0);
  });

  it('maps verified → L2', () => {
    expect(kycLevelFromStatus('verified', null)).toBe(2);
  });

  it('overrides to L0 if suspended, regardless of kycStatus', () => {
    expect(kycLevelFromStatus('verified', new Date('2025-12-01'))).toBe(0);
    expect(kycLevelFromStatus('unverified', new Date('2025-12-01'))).toBe(0);
    expect(kycLevelFromStatus('pending', new Date('2025-12-01'))).toBe(0);
  });
});

describe('calculateVerification', () => {
  it('scores 0 for L0', () => {
    const result = calculateVerification(makeUser({ kycLevel: 0 }));
    expect(result.score).toBe(0);
    expect(result.maxPossible).toBe(50);
  });

  it('scores 10 for L1', () => {
    const result = calculateVerification(makeUser({ kycLevel: 1 }));
    expect(result.score).toBe(10);
  });

  it('scores 20 for L2', () => {
    const result = calculateVerification(makeUser({ kycLevel: 2 }));
    expect(result.score).toBe(20);
  });

  it('scores 35 for L3 (reserved for Plaid)', () => {
    const result = calculateVerification(makeUser({ kycLevel: 3 }));
    expect(result.score).toBe(35);
  });

  it('scores 50 for L4 (reserved for liveness)', () => {
    const result = calculateVerification(makeUser({ kycLevel: 4 }));
    expect(result.score).toBe(50);
  });

  it('exposes kycLevel in subMetrics', () => {
    const result = calculateVerification(makeUser({ kycLevel: 2 }));
    expect(result.subMetrics.kycLevel.raw).toMatchObject({ level: 2 });
  });
});
