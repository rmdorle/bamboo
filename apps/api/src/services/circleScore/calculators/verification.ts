// ============================================================================
// Bucket 5: Verification — max 50 pts
//
// Maps the existing kycStatus enum to a KYC level (L0–L4), then converts
// the level to a score.  L3 and L4 are unreachable until Plaid / liveness
// integrations ship — the helper returns L1/L2 regardless.
//
// kycStatus → KYC Level → Score mapping
// ─────────────────────────────────────
// unverified  → L1 → 10 pts   (phone SMS-verified at signup, floor for new users)
// pending     → L1 → 10 pts   (submission under review, same risk as unverified)
// rejected    → L0 →  0 pts   (active failure ≠ not-started; deliberate 0)
// verified    → L2 → 20 pts   (current ceiling for live integrations)
// ─ suspended (any status) → L0 → 0 pts  (loses verification credit until reinstated)
//
// Future levels (no kycStatus value maps here yet):
// L3 → 35 pts  (bank-verified via Plaid — unreachable)
// L4 → 50 pts  (address + liveness — unreachable)
//
// See also: apps/api/prisma/kycMapping.md
// ============================================================================

import type { BucketResult, KycLevel, UserInput } from '../types.js';

// ---- KYC level derivation (exported for use in repository + tests) --------

/** All kycStatus values that exist in the DB. */
type KycStatusValue = 'unverified' | 'pending' | 'verified' | 'rejected';

/**
 * Derive the KYC level from the stored status and suspension flag.
 *
 * This is the SINGLE place where kycStatus → KycLevel is encoded.
 * If the mapping changes (e.g. Plaid goes live and adds L3), only this
 * function needs updating.
 */
export function kycLevelFromStatus(
  status: KycStatusValue,
  suspendedAt: Date | null,
): KycLevel {
  if (suspendedAt !== null) return 0; // suspended users lose all verification credit

  switch (status) {
    case 'unverified':
      return 1;
    case 'pending':
      return 1;
    case 'rejected':
      return 0; // deliberate: rejection is a worse signal than not starting
    case 'verified':
      return 2;
    default: {
      // exhaustive check — TypeScript will error if a new KycStatus value is
      // added without updating this switch
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

const LEVEL_TO_SCORE: Record<KycLevel, number> = {
  0: 0,
  1: 10,
  2: 20,
  3: 35, // unreachable today
  4: 50, // unreachable today
};

// ---- Main export -----------------------------------------------------------

export function calculateVerification(user: UserInput): BucketResult {
  const level = user.kycLevel;
  const score = LEVEL_TO_SCORE[level];

  return {
    score,
    maxPossible: 50,
    subMetrics: {
      kycLevel: {
        score,
        weight: 1.0,
        raw: { level },
      },
    },
  };
}
