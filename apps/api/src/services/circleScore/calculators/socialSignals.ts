// ============================================================================
// Bucket 4: Social Signals — max 100 pts
//
// Sub-metric breakdown:
//   Weighted active vouches     40 pts  (40 %)
//   Invite quality              30 pts  (30 %)
//   Organizer track record      30 pts  (30 %)
// ============================================================================

import type {
  BucketResult,
  VouchInput,
  InviteInput,
  OrganizerStatsInput,
} from '../types.js';
import { monthsAgo } from '../timeDecay.js';

// ---- Sub-metrics -----------------------------------------------------------

/**
 * Weighted active vouches (max 40 pts).
 *
 * Each active vouch received is weighted by:
 *   voucher_score / 1000  ×  stake / 50  ×  decay_factor
 *
 * Decay: linear from lastRenewedAt (or createdAt) over 12 months.
 * Reciprocal vouches (both sides vouching each other) get 0.3× weight.
 */
function scoreWeightedVouches(
  received: VouchInput[],
  given: VouchInput[],
  now: Date,
): number {
  const activeReceived = received.filter((v) => v.status === 'active');
  if (activeReceived.length === 0) return 0;

  // Build a set of voucheeIds that the user (vouchee) has actively vouched back
  const givenActiveVoucheeIds = new Set(
    given.filter((v) => v.status === 'active').map((v) => v.voucheeId),
  );

  let totalWeight = 0;

  for (const vouch of activeReceived) {
    const referenceDate = vouch.lastRenewedAt ?? vouch.createdAt;
    const ageMonths = monthsAgo(referenceDate, now);
    let decayFactor = Math.max(0, 1 - ageMonths / 12);

    // Reciprocal: the user has also vouched back for the same person
    const isReciprocal = givenActiveVoucheeIds.has(vouch.voucherId);
    if (isReciprocal) decayFactor *= 0.3;

    const weight =
      (vouch.voucherCurrentScore / 1000) *
      (vouch.stakeAmount / 50) *
      decayFactor;

    totalWeight += weight;
  }

  return Math.min(40, totalWeight * 10);
}

/**
 * Invite quality (max 30 pts).
 * Requires min 3 invites sent before scoring (else 15 pts neutral).
 * Rate = successful invites (invitee completed ≥1 cycle) / total invites sent.
 */
function scoreInviteQuality(invites: InviteInput[]): number {
  if (invites.length < 3) return 15; // neutral — insufficient data

  const successful = invites.filter((i) => i.firstCycleCompletedAt !== null);
  const rate = successful.length / invites.length;
  return rate * 30;
}

/**
 * Organizer track record (max 30 pts).
 * If user has never organized → 15 pts neutral.
 * Else: (0.6 × completion_rate + 0.4 × retention_rate) × 30
 */
function scoreOrganizerTrackRecord(
  organizerStats: OrganizerStatsInput | null,
): number {
  if (!organizerStats || organizerStats.groups.length === 0) return 15;

  const groups = organizerStats.groups;
  const completedGroups = groups.filter((g) => g.status === 'completed');
  const completionRate = completedGroups.length / groups.length;

  const totalMembers = groups.reduce((s, g) => s + g.totalMembers, 0);
  const membersWhoStayed = groups.reduce((s, g) => s + g.membersWhoStayed, 0);
  const retentionRate = totalMembers > 0 ? membersWhoStayed / totalMembers : 0;

  return (0.6 * completionRate + 0.4 * retentionRate) * 30;
}

// ---- Main export -----------------------------------------------------------

export function calculateSocialSignals(
  received: VouchInput[],
  given: VouchInput[],
  invites: InviteInput[],
  organizerStats: OrganizerStatsInput | null,
  now: Date,
): BucketResult {
  const vouchScore = scoreWeightedVouches(received, given, now);
  const inviteScore = scoreInviteQuality(invites);
  const organizerScore = scoreOrganizerTrackRecord(organizerStats);

  const total = vouchScore + inviteScore + organizerScore;

  return {
    score: Math.round(total),
    maxPossible: 100,
    subMetrics: {
      weightedVouches: {
        score: Math.round(vouchScore),
        weight: 0.40,
        raw: {
          activeReceivedCount: received.filter((v) => v.status === 'active').length,
        },
      },
      inviteQuality: {
        score: Math.round(inviteScore),
        weight: 0.30,
        raw: {
          totalInvites: invites.length,
          successfulInvites: invites.filter((i) => i.firstCycleCompletedAt !== null)
            .length,
        },
      },
      organizerTrackRecord: {
        score: Math.round(organizerScore),
        weight: 0.30,
        raw: {
          groupsOrganized: organizerStats?.groups.length ?? 0,
          completedGroups:
            organizerStats?.groups.filter((g) => g.status === 'completed').length ?? 0,
        },
      },
    },
  };
}
