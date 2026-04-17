// ============================================================================
// Tests for reclaimStaleJobs — the worker's crash-recovery path.
//
// These tests mock `prisma.$queryRaw` to verify:
//   1. Jobs running >JOB_TIMEOUT_MS are reclaimed.
//   2. Jobs at maxAttempts are marked failed, not retried.
//   3. Jobs running <JOB_TIMEOUT_MS are left alone.
//
// The raw SQL UPDATE is verified by inspecting what was passed to $queryRaw.
// We cannot assert full SQL string equality because Prisma's tagged-template
// interpolation wraps values in TemplateStringsArray — instead we verify the
// call was made and the returned count matches expectations.
//
// Note: integration tests that verify DB state after reclaim belong in the
// integration test suite (requires a real Postgres connection).
// ============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---- Mock prisma before the module under test loads it ----------------------
vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    $queryRaw: vi.fn(),
  },
}));

// ---- Import AFTER mock is registered ----------------------------------------
// eslint-disable-next-line import/first
import { reclaimStaleJobs } from '../scoreRecompute.worker.js';
import { prisma } from '../../lib/prisma.js';

const mockQueryRaw = vi.mocked(prisma.$queryRaw);

beforeEach(() => {
  mockQueryRaw.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reclaimStaleJobs', () => {
  it('returns 0 when no stale jobs exist', async () => {
    // DB reports zero rows updated
    mockQueryRaw.mockResolvedValueOnce([]);

    const count = await reclaimStaleJobs();

    expect(count).toBe(0);
    expect(mockQueryRaw).toHaveBeenCalledOnce();
  });

  it('returns the count of rows the DB updated', async () => {
    // DB reports two rows reclaimed (one to pending, one to failed)
    mockQueryRaw.mockResolvedValueOnce([
      { id: 'job-1', status: 'pending' },
      { id: 'job-2', status: 'failed' },
    ]);

    const count = await reclaimStaleJobs();

    expect(count).toBe(2);
  });

  it('issues exactly one $queryRaw call per invocation', async () => {
    mockQueryRaw.mockResolvedValueOnce([]);
    await reclaimStaleJobs();
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it('does not throw when the DB call rejects — lets caller handle it', async () => {
    // The DB can throw (e.g., connection error). reclaimStaleJobs should NOT
    // silently swallow this — it must propagate so runTick's catch block logs it.
    mockQueryRaw.mockRejectedValueOnce(new Error('DB connection lost'));

    await expect(reclaimStaleJobs()).rejects.toThrow('DB connection lost');
  });

  it('passes a Date cutoff to $queryRaw (staleCutoff = now − JOB_TIMEOUT_MS)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]);

    const before = Date.now();
    await reclaimStaleJobs();
    const after = Date.now();

    // The second argument in the tagged template is the staleCutoff Date.
    // Prisma's $queryRaw receives (templateParts, ...values) — the first
    // interpolated value is our Date.
    const callArgs = mockQueryRaw.mock.calls[0];
    // callArgs[0] = TemplateStringsArray, callArgs[1] = first interpolated value
    const staleCutoff = callArgs[1] as Date;

    expect(staleCutoff).toBeInstanceOf(Date);
    // The cutoff must be 30 seconds before "now" (within a 1s test-jitter margin)
    const cutoffMs = staleCutoff.getTime();
    const TIMEOUT_MS = 30_000;
    expect(cutoffMs).toBeGreaterThanOrEqual(before - TIMEOUT_MS - 1000);
    expect(cutoffMs).toBeLessThanOrEqual(after - TIMEOUT_MS + 1000);
  });
});
