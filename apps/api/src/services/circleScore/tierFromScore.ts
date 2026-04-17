import type { Tier } from './types.js';

/**
 * Tier thresholds:
 *   0   – 499  → bronze
 *   500 – 699  → silver  (cold-start default 600 sits in the middle)
 *   700 – 849  → gold
 *   850 – 1000 → platinum
 *
 * Changing thresholds here automatically updates DB writes, UI labels, and
 * gate-checks — this is the single canonical mapping.
 */
export function tierFromScore(score: number): Tier {
  if (score >= 850) return 'platinum';
  if (score >= 700) return 'gold';
  if (score >= 500) return 'silver';
  return 'bronze';
}
