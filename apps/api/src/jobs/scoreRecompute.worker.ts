// ============================================================================
// scoreRecompute.worker — polls and processes ScoreRecomputeJob rows.
//
// Architecture:
//   - Node-cron schedules a tick every 5 seconds.
//   - Each tick claims up to BATCH_SIZE pending jobs using
//     FOR UPDATE SKIP LOCKED so multiple worker processes can coexist.
//   - Each job calls computeAndPersistScore, which hydrates inputs, runs
//     the pure scoring function, and writes ScoreSnapshot + ScoreEvent in
//     a single transaction.
//   - On failure: attempts++ and status stays 'pending' if attempts <
//     maxAttempts; otherwise status → 'failed'.
//   - A 30-second per-job timeout aborts hung recomputations early.
//
// Observability:
//   - Every job outcome is logged to stdout with userId, duration, and score.
//   - Failed jobs log full error messages for the nightly alert sweep.
// ============================================================================

import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { computeAndPersistScore } from '../services/circleScore/circleScore.service.js';

const BATCH_SIZE = 10;
const JOB_TIMEOUT_MS = 30_000;
const POLL_CRON = '*/5 * * * * *'; // every 5 seconds (node-cron second-level)

let isRunning = false;

/**
 * Reset any jobs that have been stuck in 'running' state longer than
 * JOB_TIMEOUT_MS. This happens when a worker process crashes mid-job — the row
 * stays 'running' forever because the crash prevents the finally-block from
 * running.
 *
 * - If attempts < maxAttempts  → reset to 'pending' (will be retried next tick)
 * - If attempts >= maxAttempts → mark 'failed' (give up)
 *
 * Concurrency: two workers calling this simultaneously are safe — Postgres
 * UPDATE is per-row atomic so each row is reclaimed by exactly one worker.
 *
 * Exported for unit testing.
 */
export async function reclaimStaleJobs(): Promise<number> {
  const staleCutoff = new Date(Date.now() - JOB_TIMEOUT_MS);

  const rows = await prisma.$queryRaw<Array<{ id: string; status: string }>>`
    UPDATE "score_recompute_jobs"
    SET
      "status" = CASE
        WHEN "attempts" >= "maxAttempts"
          THEN 'failed'::"ScoreRecomputeJobStatus"
        ELSE 'pending'::"ScoreRecomputeJobStatus"
      END,
      "startedAt" = NULL,
      "errorMessage" = CASE
        WHEN "attempts" >= "maxAttempts"
          THEN 'Exceeded max attempts after stale reclaim'
        ELSE "errorMessage"
      END,
      "failedAt" = CASE
        WHEN "attempts" >= "maxAttempts" THEN NOW()
        ELSE "failedAt"
      END
    WHERE "status" = 'running'::"ScoreRecomputeJobStatus"
      AND "startedAt" < ${staleCutoff}
    RETURNING "id", "status"
  `;

  return rows.length;
}

async function claimBatch(): Promise<Array<{ id: string; userId: string; reason: string; attempts: number; maxAttempts: number }>> {
  return prisma.$queryRaw<Array<{ id: string; userId: string; reason: string; attempts: number; maxAttempts: number }>>`
    UPDATE "score_recompute_jobs"
    SET "status"    = 'running',
        "startedAt" = now(),
        "attempts"  = "attempts" + 1
    WHERE "id" IN (
      SELECT "id"
        FROM "score_recompute_jobs"
       WHERE "status" = 'pending'
       ORDER BY "priority" DESC, "enqueuedAt" ASC
       LIMIT ${BATCH_SIZE}
       FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "userId", "reason", "attempts", "maxAttempts"
  `;
}

async function markCompleted(jobId: string): Promise<void> {
  await prisma.scoreRecomputeJob.update({
    where: { id: jobId },
    data: { status: 'completed', completedAt: new Date() },
  });
}

async function markRetryOrFailed(jobId: string, attempts: number, maxAttempts: number, error: string): Promise<void> {
  if (attempts < maxAttempts) {
    // Return to pending for retry (reset status, keep incremented attempts)
    await prisma.scoreRecomputeJob.update({
      where: { id: jobId },
      data: {
        status: 'pending',
        errorMessage: error,
        startedAt: null,
      },
    });
  } else {
    await prisma.scoreRecomputeJob.update({
      where: { id: jobId },
      data: {
        status: 'failed',
        errorMessage: error,
        failedAt: new Date(),
      },
    });
  }
}

async function processJob(job: { id: string; userId: string; reason: string; attempts: number; maxAttempts: number }): Promise<void> {
  const start = Date.now();

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Job timeout after ${JOB_TIMEOUT_MS}ms`)), JOB_TIMEOUT_MS),
  );

  try {
    const result = await Promise.race([
      computeAndPersistScore(job.userId, { skipCache: true, reason: job.reason }),
      timeoutPromise,
    ]);

    await markCompleted(job.id);

    const elapsed = Date.now() - start;
    console.log(
      `[scoreWorker] user=${job.userId} score=${result.score} tier=${result.tier} elapsed=${elapsed}ms`,
    );
  } catch (err) {
    const error = (err as Error).message ?? String(err);
    const elapsed = Date.now() - start;
    console.error(
      `[scoreWorker] FAILED user=${job.userId} attempt=${job.attempts}/${job.maxAttempts} elapsed=${elapsed}ms:`,
      error,
    );
    await markRetryOrFailed(job.id, job.attempts, job.maxAttempts, error);
  }
}

async function runTick(): Promise<void> {
  if (isRunning) return; // prevent overlapping ticks
  isRunning = true;

  try {
    // Reclaim any jobs frozen by a previous worker crash before claiming new work.
    const reclaimed = await reclaimStaleJobs();
    if (reclaimed > 0) {
      console.log(`[scoreWorker] reclaimed ${reclaimed} stale job(s) back to pending`);
    }

    const batch = await claimBatch();
    if (batch.length === 0) return;

    console.log(`[scoreWorker] tick: claimed ${batch.length} jobs`);

    // Process jobs concurrently within the batch.
    // Individual job errors are caught inside processJob.
    await Promise.all(batch.map(processJob));
  } catch (err) {
    console.error('[scoreWorker] tick error:', (err as Error).message);
  } finally {
    isRunning = false;
  }
}

/** Start the score recompute worker. Returns the cron task for shutdown. */
export function startScoreRecomputeWorker(): ReturnType<typeof cron.schedule> {
  const task = cron.schedule(POLL_CRON, () => {
    runTick().catch((err) => {
      console.error('[scoreWorker] unhandled tick error:', err);
    });
  });

  console.log('[scoreWorker] started (polling every 5s)');
  return task;
}
