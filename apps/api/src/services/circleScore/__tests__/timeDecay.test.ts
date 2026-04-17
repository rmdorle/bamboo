import { describe, it, expect } from 'vitest';
import {
  halfLifeWeight,
  linearDecay,
  piecewiseLerp,
  median,
  monthsAgo,
  daysAgo,
  countDistinctMonths,
} from '../timeDecay.js';

const NOW = new Date('2026-01-01T00:00:00Z');

describe('monthsAgo', () => {
  it('returns ~12 for a date one year ago', () => {
    const oneYearAgo = new Date('2025-01-01T00:00:00Z');
    expect(monthsAgo(oneYearAgo, NOW)).toBeCloseTo(12, 0);
  });

  it('returns 0 for now', () => {
    expect(monthsAgo(NOW, NOW)).toBe(0);
  });
});

describe('daysAgo', () => {
  it('returns 30 for 30 days ago', () => {
    const thirtyDaysAgo = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000);
    expect(daysAgo(thirtyDaysAgo, NOW)).toBeCloseTo(30, 1);
  });
});

describe('halfLifeWeight', () => {
  it('returns 1 for an event at now', () => {
    expect(halfLifeWeight(NOW, NOW, 12)).toBe(1);
  });

  it('returns 0.5 at exactly one half-life', () => {
    const oneYearAgo = new Date('2025-01-01T00:00:00Z');
    expect(halfLifeWeight(oneYearAgo, NOW, 12)).toBeCloseTo(0.5, 2);
  });

  it('returns 0.25 at two half-lives (using 30-day month definition)', () => {
    // Use exactly 24 × 30-day months so the 30-day month constant doesn't cause drift
    const twoYearsAgo = new Date(NOW.getTime() - 24 * 30 * 24 * 3600 * 1000);
    expect(halfLifeWeight(twoYearsAgo, NOW, 12)).toBeCloseTo(0.25, 3);
  });

  it('produces larger weight for recent events', () => {
    const recent = new Date(NOW.getTime() - 30 * 24 * 3600 * 1000);
    const old = new Date(NOW.getTime() - 300 * 24 * 3600 * 1000);
    expect(halfLifeWeight(recent, NOW, 12)).toBeGreaterThan(halfLifeWeight(old, NOW, 12));
  });
});

describe('linearDecay', () => {
  it('returns 1 at time 0', () => {
    expect(linearDecay(NOW, NOW, 24)).toBe(1);
  });

  it('returns 0.5 at half the window', () => {
    const halfWindow = new Date(NOW.getTime() - 12 * 30 * 24 * 3600 * 1000);
    expect(linearDecay(halfWindow, NOW, 24)).toBeCloseTo(0.5, 1);
  });

  it('clamps to 0 beyond the window', () => {
    const veryOld = new Date(NOW.getTime() - 100 * 30 * 24 * 3600 * 1000);
    expect(linearDecay(veryOld, NOW, 24)).toBe(0);
  });
});

describe('piecewiseLerp', () => {
  const bp: [number, number][] = [[0, 0], [10, 100], [20, 50]];

  it('returns first y for x below first breakpoint', () => {
    expect(piecewiseLerp(-5, bp)).toBe(0);
  });

  it('returns last y for x above last breakpoint', () => {
    expect(piecewiseLerp(25, bp)).toBe(50);
  });

  it('interpolates correctly between breakpoints', () => {
    // midpoint between (0,0) and (10,100) → x=5, y=50
    expect(piecewiseLerp(5, bp)).toBeCloseTo(50, 5);
    // midpoint between (10,100) and (20,50) → x=15, y=75
    expect(piecewiseLerp(15, bp)).toBeCloseTo(75, 5);
  });
});

describe('median', () => {
  it('returns middle value for odd-length array', () => {
    expect(median([1, 3, 2])).toBe(2);
  });

  it('returns average of two middle values for even-length array', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('returns fallback for empty array', () => {
    expect(median([], 99)).toBe(99);
  });
});

describe('countDistinctMonths', () => {
  it('counts distinct calendar months', () => {
    const dates = [
      new Date('2026-01-05'),
      new Date('2026-01-25'),
      new Date('2026-02-10'),
    ];
    expect(countDistinctMonths(dates)).toBe(2);
  });

  it('returns 0 for empty array', () => {
    expect(countDistinctMonths([])).toBe(0);
  });
});
