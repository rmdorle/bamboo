import { describe, it, expect } from 'vitest';
import { calculateSocialSignals } from '../calculators/socialSignals.js';
import type { VouchInput, InviteInput, OrganizerStatsInput } from '../types.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const USER_ID = 'user-abc';
const VOUCHER_ID = 'voucher-xyz';

function makeVouch(overrides: Partial<VouchInput> = {}): VouchInput {
  return {
    id: 'v1',
    voucherId: VOUCHER_ID,
    voucheeId: USER_ID,
    stakeAmount: 50,
    status: 'active',
    createdAt: new Date('2025-12-01'), // 1 month ago — fresh
    resolvedAt: null,
    lastRenewedAt: null,
    voucherCurrentScore: 800,
    ...overrides,
  };
}

function makeInvite(overrides: Partial<InviteInput> = {}): InviteInput {
  return {
    id: 'i1',
    sentAt: new Date('2025-06-01'),
    acceptedAt: new Date('2025-06-10'),
    firstCycleCompletedAt: new Date('2025-12-01'),
    ...overrides,
  };
}

describe('calculateSocialSignals — zero data', () => {
  it('returns neutral scores for all sub-metrics', () => {
    const result = calculateSocialSignals([], [], [], null, NOW);
    // vouches=0, invite=15 neutral, organizer=15 neutral
    expect(result.subMetrics.inviteQuality.score).toBe(15);
    expect(result.subMetrics.organizerTrackRecord.score).toBe(15);
    expect(result.subMetrics.weightedVouches.score).toBe(0);
  });
});

describe('calculateSocialSignals — weighted vouches', () => {
  it('caps vouch score at 40', () => {
    // 10 perfect vouches all with max stake from platinum users
    const vouches = Array.from({ length: 10 }, (_, i) =>
      makeVouch({ id: `v${i}`, stakeAmount: 50, voucherCurrentScore: 1000 }),
    );
    const result = calculateSocialSignals(vouches, [], [], null, NOW);
    expect(result.subMetrics.weightedVouches.score).toBe(40);
  });

  it('decays vouches older than 12 months', () => {
    const fresh = makeVouch({ createdAt: new Date('2025-12-01') }); // 1 month ago
    const old = makeVouch({ id: 'v2', createdAt: new Date('2024-12-01') }); // 13 months ago
    const freshResult = calculateSocialSignals([fresh], [], [], null, NOW);
    const oldResult = calculateSocialSignals([old], [], [], null, NOW);
    expect(freshResult.subMetrics.weightedVouches.score).toBeGreaterThan(
      oldResult.subMetrics.weightedVouches.score,
    );
  });

  it('reduces reciprocal vouches to 0.3× weight', () => {
    // User has a vouch from VOUCHER_ID (received) AND vouches back (given)
    const received = makeVouch(); // VOUCHER_ID → USER_ID
    const given: VouchInput = {
      id: 'g1',
      voucherId: USER_ID,
      voucheeId: VOUCHER_ID, // USER_ID → VOUCHER_ID (reciprocal)
      stakeAmount: 50,
      status: 'active',
      createdAt: new Date('2025-12-01'),
      resolvedAt: null,
      lastRenewedAt: null,
      voucherCurrentScore: 600,
    };
    const withReciprocal = calculateSocialSignals([received], [given], [], null, NOW);
    const withoutReciprocal = calculateSocialSignals([received], [], [], null, NOW);
    // Reciprocal should score lower due to 0.3× discount
    expect(withReciprocal.subMetrics.weightedVouches.score).toBeLessThan(
      withoutReciprocal.subMetrics.weightedVouches.score,
    );
  });

  it('scores higher for high-score vouchers than low-score', () => {
    const platinum = makeVouch({ voucherCurrentScore: 1000 });
    const bronze = makeVouch({ id: 'v2', voucherCurrentScore: 200 });
    const platinumResult = calculateSocialSignals([platinum], [], [], null, NOW);
    const bronzeResult = calculateSocialSignals([bronze], [], [], null, NOW);
    expect(platinumResult.subMetrics.weightedVouches.score).toBeGreaterThan(
      bronzeResult.subMetrics.weightedVouches.score,
    );
  });

  it('ignores resolved/expired vouches', () => {
    const resolved = makeVouch({ status: 'resolved_failure' });
    const result = calculateSocialSignals([resolved], [], [], null, NOW);
    expect(result.subMetrics.weightedVouches.score).toBe(0);
  });
});

describe('calculateSocialSignals — invite quality', () => {
  it('returns 15 neutral for fewer than 3 invites', () => {
    const result = calculateSocialSignals([], [], [makeInvite()], null, NOW);
    expect(result.subMetrics.inviteQuality.score).toBe(15);
  });

  it('scores 30 for 100 % successful invites (≥3)', () => {
    const invites = Array.from({ length: 5 }, (_, i) =>
      makeInvite({ id: `i${i}`, firstCycleCompletedAt: new Date('2025-12-01') }),
    );
    const result = calculateSocialSignals([], [], invites, null, NOW);
    expect(result.subMetrics.inviteQuality.score).toBe(30);
  });

  it('scores 0 for 0 successful invites (≥3 sent)', () => {
    const invites = Array.from({ length: 4 }, (_, i) =>
      makeInvite({ id: `i${i}`, firstCycleCompletedAt: null, acceptedAt: null }),
    );
    const result = calculateSocialSignals([], [], invites, null, NOW);
    expect(result.subMetrics.inviteQuality.score).toBe(0);
  });
});

describe('calculateSocialSignals — organizer track record', () => {
  it('returns 15 neutral when no groups organized', () => {
    const result = calculateSocialSignals([], [], [], null, NOW);
    expect(result.subMetrics.organizerTrackRecord.score).toBe(15);
  });

  it('scores 30 for perfect completion + perfect retention', () => {
    const stats: OrganizerStatsInput = {
      groups: [{ status: 'completed', totalMembers: 6, membersWhoStayed: 6 }],
    };
    const result = calculateSocialSignals([], [], [], stats, NOW);
    expect(result.subMetrics.organizerTrackRecord.score).toBe(30);
  });

  it('penalizes dropout-heavy groups', () => {
    const goodStats: OrganizerStatsInput = {
      groups: [{ status: 'completed', totalMembers: 6, membersWhoStayed: 6 }],
    };
    const badStats: OrganizerStatsInput = {
      groups: [{ status: 'completed', totalMembers: 6, membersWhoStayed: 2 }],
    };
    const goodResult = calculateSocialSignals([], [], [], goodStats, NOW);
    const badResult = calculateSocialSignals([], [], [], badStats, NOW);
    expect(goodResult.subMetrics.organizerTrackRecord.score).toBeGreaterThan(
      badResult.subMetrics.organizerTrackRecord.score,
    );
  });
});
