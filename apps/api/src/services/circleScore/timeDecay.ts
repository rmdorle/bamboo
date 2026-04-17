// ============================================================================
// Time-decay helpers
//
// All functions are pure — they take explicit `now` parameters so tests can
// control time without mocking Date. Used by multiple calculators.
// ============================================================================

/** Milliseconds per unit of time. */
const MS = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
};

/** Fractional months between `date` and `now`. */
export function monthsAgo(date: Date, now: Date): number {
  return (now.getTime() - date.getTime()) / MS.month;
}

/** Fractional days between `date` and `now`. */
export function daysAgo(date: Date, now: Date): number {
  return (now.getTime() - date.getTime()) / MS.day;
}

/** Fractional hours between `date` and `now`. */
export function hoursAgo(date: Date, now: Date): number {
  return (now.getTime() - date.getTime()) / MS.hour;
}

/**
 * Exponential (half-life) decay weight.
 *
 * Returns 1 for an event that happened right now, 0.5 at `halfLifeMonths`,
 * 0.25 at `2 × halfLifeMonths`, etc.
 *
 * Example: `halfLifeWeight(payment.dueDate, now, 12)` gives payments from a
 * year ago half the weight of recent ones.
 */
export function halfLifeWeight(date: Date, now: Date, halfLifeMonths: number): number {
  const ma = monthsAgo(date, now);
  return Math.pow(0.5, ma / halfLifeMonths);
}

/**
 * Linear decay from 1 → 0 over `totalMonths`.
 * Returns 0 for events older than `totalMonths`.
 */
export function linearDecay(date: Date, now: Date, totalMonths: number): number {
  const ma = monthsAgo(date, now);
  return Math.max(0, 1 - ma / totalMonths);
}

/**
 * Piecewise-linear interpolation through an ordered list of (x, y) breakpoints.
 * x values must be ascending.  Returns the y at the first breakpoint for x ≤
 * breakpoints[0][0], and the y at the last breakpoint for x ≥ last x.
 */
export function piecewiseLerp(x: number, breakpoints: [number, number][]): number {
  if (breakpoints.length === 0) return 0;
  if (x <= breakpoints[0][0]) return breakpoints[0][1];
  if (x >= breakpoints[breakpoints.length - 1][0]) return breakpoints[breakpoints.length - 1][1];

  for (let i = 0; i < breakpoints.length - 1; i++) {
    const [x0, y0] = breakpoints[i];
    const [x1, y1] = breakpoints[i + 1];
    if (x <= x1) {
      const t = (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }

  return breakpoints[breakpoints.length - 1][1];
}

/**
 * Median of an array of numbers.  Returns `fallback` for empty arrays.
 */
export function median(values: number[], fallback = 0): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Count distinct calendar months (YYYY-MM) that the given dates fall in.
 */
export function countDistinctMonths(dates: Date[]): number {
  const months = new Set(dates.map((d) => `${d.getFullYear()}-${d.getMonth()}`));
  return months.size;
}
