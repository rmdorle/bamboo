// ============================================================================
// Classifier tests — all 13 cases from the Sub-phase 3B spec
// ============================================================================

import { describe, it, expect } from 'vitest';
import { classifyExit } from '../classifier.js';
import { NO_CLASSIFICATION, PENALTIES } from '../types.js';
import type {
  ClassificationInput,
  ClassificationMember,
  ClassificationGroup,
  ClassificationPayment,
  ClassificationCommunication,
} from '../types.js';

// ============================================================================
// Test fixtures / builders
// ============================================================================

const NOW = new Date('2026-03-01T00:00:00Z');

// Day offsets from an arbitrary epoch so tests use relative dates
const D = (iso: string) => new Date(iso);

const MONTHLY_GROUP: ClassificationGroup = {
  id: 'g1',
  frequency: 'monthly',
  pausedAt: null,
};

const BASE_MEMBER: ClassificationMember = {
  id: 'mem1',
  groupId: 'g1',
  userId: 'u1',
  status: 'active',
  payoutPosition: 1,
  joinedAt: D('2025-01-01T00:00:00Z'),
  leftAt: null,
  payoutReceivedAt: null,
  exitType: null,
  exitPenaltyApplied: 0,
};

function payment(
  id: string,
  dueDate: string,
  status: ClassificationPayment['status'],
  paidAt: string | null = null,
  groupPausedAt: string | null = null,
): ClassificationPayment {
  return {
    id,
    dueDate: D(dueDate),
    paidAt: paidAt ? D(paidAt) : null,
    status,
    groupPausedAt: groupPausedAt ? D(groupPausedAt) : null,
  };
}

function comm(
  id: string,
  type: ClassificationCommunication['type'],
  createdAt: string,
): ClassificationCommunication {
  return { id, userId: 'u1', groupId: 'g1', type, createdAt: D(createdAt) };
}

function makeInput(
  overrides: Partial<ClassificationInput> & {
    memberOverrides?: Partial<ClassificationMember>;
  },
): ClassificationInput {
  const { memberOverrides, ...rest } = overrides;
  return {
    member: { ...BASE_MEMBER, ...memberOverrides },
    group: MONTHLY_GROUP,
    payments: [],
    rounds: [],
    communications: [],
    now: NOW,
    ...rest,
  };
}

// ============================================================================
// Tests
// ============================================================================

describe('classifyExit', () => {
  // ---- Test 1 ---------------------------------------------------------------
  it('1. All payments on time → NO_CLASSIFICATION', () => {
    // Member received payout, made all subsequent payments confirmed.
    const PAYOUT_DATE = '2025-06-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: {
        payoutReceivedAt: D(PAYOUT_DATE),
      },
      payments: [
        payment('p1', '2025-07-01T00:00:00Z', 'confirmed', '2025-07-01T00:00:00Z'),
        payment('p2', '2025-08-01T00:00:00Z', 'confirmed', '2025-08-01T00:00:00Z'),
      ],
    });

    expect(classifyExit(input)).toBe(NO_CLASSIFICATION);
  });

  // ---- Test 2 ---------------------------------------------------------------
  it('2. 1 missed post-payout, no comm → post_payout_warning', () => {
    // Miss must be < 30 days before NOW so the silence threshold doesn't fire.
    // 2026-02-01 is 28 days before NOW (2026-03-01).
    const PAYOUT_DATE = '2026-01-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        payment('p1', '2026-02-01T00:00:00Z', 'missed'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_warning');
    expect(r.penalty).toBe(PENALTIES.post_payout_warning);
    expect(r.reversibleUntil).not.toBeNull();
  });

  // ---- Test 3 ---------------------------------------------------------------
  it('3. 1 missed post-payout, same-day in_app_message → NO_CLASSIFICATION', () => {
    const PAYOUT_DATE = '2026-01-01T00:00:00Z';
    const DUE = '2026-02-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [payment('p1', DUE, 'missed')],
      communications: [comm('c1', 'in_app_message', '2026-02-01T09:00:00Z')], // same day
    });

    expect(classifyExit(input)).toBe(NO_CLASSIFICATION);
  });

  // ---- Test 4 ---------------------------------------------------------------
  it('4. 2 consecutive missed, no comm → post_payout_drift', () => {
    // Both misses must be < 30 days before NOW so silence threshold doesn't fire.
    // First miss: 2026-02-01 (28 days ago), second: 2026-03-01 (= NOW, 0 days ago).
    const PAYOUT_DATE = '2026-01-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        payment('p1', '2026-02-01T00:00:00Z', 'missed'),
        payment('p2', '2026-03-01T00:00:00Z', 'missed'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_drift');
    expect(r.penalty).toBe(PENALTIES.post_payout_drift);
    expect(r.reversibleUntil).not.toBeNull();
  });

  // ---- Test 5 ---------------------------------------------------------------
  it('5. 2 consecutive missed, organizer_report between → warning (first miss covered)', () => {
    // Communication falls in miss1's window [miss1.due, miss2.due), so miss1
    // is forgiven.  miss2 has no communication in its window → 1 uncommunicated
    // trailing miss → warning.
    // Both misses within 30 days of NOW to avoid silence threshold.
    const PAYOUT_DATE = '2026-01-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        payment('p1', '2026-02-01T00:00:00Z', 'missed'),
        payment('p2', '2026-03-01T00:00:00Z', 'missed'),
      ],
      communications: [
        // Between miss1 dueDate (Feb 1) and miss2 dueDate (Mar 1) — covers miss1
        comm('c1', 'organizer_report', '2026-02-15T00:00:00Z'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_warning');
  });

  // ---- Test 6 ---------------------------------------------------------------
  it('6. 3+ missed post-payout → post_payout_ghost', () => {
    const PAYOUT_DATE = '2025-05-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        payment('p1', '2025-06-01T00:00:00Z', 'missed'),
        payment('p2', '2025-07-01T00:00:00Z', 'missed'),
        payment('p3', '2025-08-01T00:00:00Z', 'missed'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_ghost');
    expect(r.penalty).toBe(PENALTIES.post_payout_ghost);
    expect(r.reversibleUntil).toBeNull(); // permanent
  });

  // ---- Test 7 ---------------------------------------------------------------
  it('7. First miss 35 days ago, no cures, no comms → ghost (silence threshold)', () => {
    // Only 1 miss, but it's 35 days before NOW → silence threshold fires.
    const PAYOUT_DATE = '2025-12-01T00:00:00Z';
    const FIRST_MISS  = '2026-01-24T00:00:00Z'; // ~35 days before NOW (2026-03-01)

    // 35 days before 2026-03-01 = 2026-01-24
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [payment('p1', FIRST_MISS, 'missed')],
      now: NOW,
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_ghost');
    expect(r.reason).toMatch(/silence threshold/i);
  });

  // ---- Test 8 ---------------------------------------------------------------
  it('8. Left pre-payout, leave_flow exists → noticed_pre_payout', () => {
    const LEFT_AT = '2025-06-15T00:00:00Z';
    const input = makeInput({
      memberOverrides: {
        payoutReceivedAt: null,
        leftAt: D(LEFT_AT),
        status: 'removed',
      },
      communications: [
        comm('c1', 'leave_flow', '2025-06-14T00:00:00Z'), // 1 day before leftAt
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('noticed_pre_payout');
    expect(r.penalty).toBe(PENALTIES.noticed_pre_payout);
    expect(r.reversibleUntil).toBeNull();
  });

  // ---- Test 9 ---------------------------------------------------------------
  it('9. Left pre-payout, no leave_flow → silent_pre_payout', () => {
    const LEFT_AT = '2025-06-15T00:00:00Z';
    const input = makeInput({
      memberOverrides: {
        payoutReceivedAt: null,
        leftAt: D(LEFT_AT),
        status: 'removed',
      },
      // no communications, or only non-leave_flow types
      communications: [comm('c1', 'in_app_message', '2025-06-14T00:00:00Z')],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('silent_pre_payout');
    expect(r.penalty).toBe(PENALTIES.silent_pre_payout);
  });

  // ---- Test 10 --------------------------------------------------------------
  it('10. Left post-payout, all paid → clean_post_payout', () => {
    const PAYOUT_DATE = '2025-04-01T00:00:00Z';
    const LEFT_AT     = '2025-08-15T00:00:00Z';
    const input = makeInput({
      memberOverrides: {
        payoutReceivedAt: D(PAYOUT_DATE),
        leftAt: D(LEFT_AT),
        status: 'removed',
      },
      payments: [
        payment('p1', '2025-05-01T00:00:00Z', 'confirmed', '2025-05-01T00:00:00Z'),
        payment('p2', '2025-06-01T00:00:00Z', 'confirmed', '2025-06-01T00:00:00Z'),
        payment('p3', '2025-07-01T00:00:00Z', 'confirmed', '2025-07-01T00:00:00Z'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('clean_post_payout');
    expect(r.penalty).toBe(PENALTIES.clean_post_payout); // -10
    expect(r.reversibleUntil).toBeNull();
  });

  // ---- Test 11 --------------------------------------------------------------
  it('11. Continuous circle, round 2 payout, then 2 missed → drift (clock starts at round 2)', () => {
    // Payments p1/p2 are from round 1 (before payout) — should be ignored.
    // Payout received during round 2.  Payments p3/p4 are post-payout misses.
    // Post-payout misses must be within 30 days of NOW to avoid silence threshold.
    const PAYOUT_DATE = '2026-01-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        // Pre-payout (should be excluded from ghost check)
        payment('p1', '2025-11-01T00:00:00Z', 'confirmed', '2025-11-01T00:00:00Z'),
        payment('p2', '2025-12-01T00:00:00Z', 'confirmed', '2025-12-01T00:00:00Z'),
        // Post-payout misses (within 30 days of NOW = 2026-03-01)
        payment('p3', '2026-02-01T00:00:00Z', 'missed'),
        payment('p4', '2026-03-01T00:00:00Z', 'missed'),
      ],
    });

    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_drift');
  });

  // ---- Test 12 --------------------------------------------------------------
  it('12. Pause covers the only post-payout missed payment → NO_CLASSIFICATION', () => {
    const PAYOUT_DATE = '2025-06-01T00:00:00Z';
    // Payment due 2025-07-01.  Group was paused 2025-06-15 (before dueDate).
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        payment('p1', '2025-07-01T00:00:00Z', 'missed', null, '2025-06-15T00:00:00Z'),
      ],
    });

    expect(classifyExit(input)).toBe(NO_CLASSIFICATION);
  });

  // ---- Test 13 --------------------------------------------------------------
  it('13. drift member cures first miss but not second → warning with +50 net delta', () => {
    // Setup: 2 misses → drift classification.
    // Then first miss is cured.  The service layer (tested separately) should
    // call the classifier again and get warning.
    // This test verifies the CLASSIFIER produces warning when the remaining
    // uncommunicated streak is 1 (first miss cured, second still missed).
    // Second miss must be within 30 days of NOW to avoid silence threshold.
    const PAYOUT_DATE = '2025-12-01T00:00:00Z';
    const input = makeInput({
      memberOverrides: { payoutReceivedAt: D(PAYOUT_DATE) },
      payments: [
        // First miss was cured (becomes last good payment → lastGoodIdx advances past it)
        payment('p1', '2026-01-01T00:00:00Z', 'cured', '2026-01-20T00:00:00Z'),
        // Second miss still open (28 days before NOW → < 30 → no silence threshold)
        payment('p2', '2026-02-01T00:00:00Z', 'missed'),
      ],
    });

    // After p1 is cured, lastGoodIdx advances to p1.
    // streakPayments = [p2], missedInStreak = [p2].
    // No communication for p2 → 1 trailing uncommunicated miss → warning.
    const result = classifyExit(input);
    expect(result).not.toBe(NO_CLASSIFICATION);
    const r = result as import('../types.js').ExitClassification;
    expect(r.exitType).toBe('post_payout_warning');
    expect(r.penalty).toBe(PENALTIES.post_payout_warning); // 30

    // Service layer invariant (documented here, tested in service tests):
    // When this reclassification happens, the ScoreEvent delta = new_penalty -
    // old_penalty = 30 - 80 → +50 net benefit written as inverse ScoreEvent.
  });
});
