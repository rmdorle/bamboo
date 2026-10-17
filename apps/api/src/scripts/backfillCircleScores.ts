/**
 * Circle Score backfill script — Sub-phase 3C
 *
 * Iterates over all non-suspended users, forces a score recomputation, and
 * writes the result to ScoreSnapshot + ScoreEvent + User.currentScore.
 *
 * Before modifying any user's score the script writes a "pre-backfill"
 * ScoreSnapshot (inputsHash = 'pre_backfill_<ISO-timestamp>') so the prior
 * state is preserved and the run is reversible.
 *
 * Usage:
 *   # Dry run — default; shows what would change, writes nothing:
 *   pnpm -C apps/api tsx src/scripts/backfillCircleScores.ts
 *
 *   # Real run — commits all changes:
 *   pnpm -C apps/api tsx src/scripts/backfillCircleScores.ts --execute
 *
 * Flags:
 *   --execute   Persist changes (dry-run is the default).
 *   --verbose   Print every user processed, not just those that change.
 *   --force     Bypass the ScoreSnapshot cache on every user (slower but
 *               guarantees a fresh computation from source data).
 *   --limit N   Stop after processing N users.
 *
 * Dry-run output includes:
 *   • Up to 10 random sample rows.
 *   • ALL users where |delta| > 200 — listed individually.
 *   • Time estimate and DB-load estimate for the real run.
 *
 * Behaviour:
 *   • Processes in batches of 100 with a 500 ms pause between batches.
 *   • Logs a WARN line for any user whose score moves by more than 150 points.
 *   • Idempotent: repeat runs are no-ops for users whose inputs haven't changed
 *     (unless --force is passed).
 */

import { PrismaClient, CircleTier } from '@prisma/client';
import { computeAndPersistScore, calculateCircleScore } from '../services/circleScore/circleScore.service.js';
import { fetchScoringInputs } from '../services/circleScore/repository.js';

// ── Config ────────────────────────────────────────────────────────────────────

const BATCH_SIZE = 100;
const BATCH_PAUSE_MS = 500;
/** Log a WARN for any user whose score moves by more than this. */
const WARN_DELTA_THRESHOLD = 150;
/** Log ALL individual records where |delta| > this in the dry-run report. */
const LARGE_DELTA_THRESHOLD = 200;
/** Rows shown as random samples in dry-run output. */
const SAMPLE_COUNT = 10;

// ── CLI flags ─────────────────────────────────────────────────────────────────

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
const dryRun = !execute;
const verbose = args.has('--verbose');
const skipCache = args.has('--force');

let userLimit = Infinity;
const limitIdx = process.argv.indexOf('--limit');
if (limitIdx !== -1) {
  const n = parseInt(process.argv[limitIdx + 1] ?? '', 10);
  if (Number.isFinite(n) && n > 0) userLimit = n;
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────

const prisma = new PrismaClient();

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Shuffle an array in place using Fisher-Yates. */
function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ── Stats ─────────────────────────────────────────────────────────────────────

interface DryRunRow {
  userId: string;
  from: number | null;
  to: number;
  delta: number | null;
  tier: string;
}

const stats = {
  processed: 0,
  changed: 0,
  errors: 0,
  warnCount: 0,
};

const dryRunRows: DryRunRow[] = [];

// ── Pre-backfill snapshot writer ──────────────────────────────────────────────

const PRE_BACKFILL_TS = new Date().toISOString();
const PRE_BACKFILL_HASH = `pre_backfill_${PRE_BACKFILL_TS}`;

/**
 * Write a sentinel ScoreSnapshot that records the user's score before any
 * backfill changes.  Uses a stable hash so re-runs don't double-write.
 */
async function writePreBackfillSnapshot(userId: string, currentScore: number): Promise<void> {
  const existingGuard = await prisma.scoreSnapshot.findFirst({
    where: {
      userId,
      inputsHash: { startsWith: 'pre_backfill_' },
    },
  });
  if (existingGuard) {
    console.info(
      JSON.stringify({
        level: 'INFO',
        event: 'pre_backfill_sentinel_exists',
        userId,
        existingSentinelRecordedAt: (existingGuard.breakdown as Record<string, unknown>)?.recordedAt ?? null,
        existingSentinelRunId: existingGuard.inputsHash,
        message: 'Skipping user — pre-backfill sentinel already exists (likely retry after partial failure)',
      }),
    );
    return;
  }

  await prisma.scoreSnapshot.create({
    data: {
      userId,
      inputsHash: PRE_BACKFILL_HASH,
      score: currentScore,
      tier: scoreTier(currentScore) as CircleTier,
      // Bucket columns are required (NOT NULL). Sentinel rows don't have
      // per-bucket breakdowns — use 0 as a placeholder. The breakdown JSON
      // and _isPreBackfillSnapshot flag identify this as a sentinel.
      paymentBucket: 0,
      commitmentBucket: 0,
      tenureBucket: 0,
      socialBucket: 0,
      verificationBucket: 0,
      breakdown: {
        _isPreBackfillSnapshot: true,
        scoreBeforeBackfill: currentScore,
        recordedAt: PRE_BACKFILL_TS,
      },
      computedAt: new Date(),
    },
  });
}

/** Derive tier from score — mirrors tiers.ts thresholds. */
function scoreTier(score: number): string {
  if (score >= 850) return 'platinum';
  if (score >= 700) return 'gold';
  if (score >= 500) return 'silver';
  return 'bronze';
}

// ── Core ──────────────────────────────────────────────────────────────────────

async function processUser(userId: string, previousScore: number | null): Promise<void> {
  const now = new Date();

  if (dryRun) {
    const input = await fetchScoringInputs(userId, now);
    const result = calculateCircleScore(input);
    const newScore = result.score;
    const delta = previousScore !== null ? newScore - previousScore : null;

    if (verbose || (delta !== null && Math.abs(delta) > 0)) {
      const deltaStr = delta !== null ? `${delta >= 0 ? '+' : ''}${delta}` : 'new';
      console.log(`  [DRY] ${userId}  ${previousScore ?? '—'} → ${newScore}  (Δ ${deltaStr})  [${result.tier}]`);
    }

    if (delta !== null && Math.abs(delta) >= WARN_DELTA_THRESHOLD) {
      console.warn(`  WARN  ${userId}  ${previousScore} → ${newScore}  (Δ ${delta})`);
    }

    dryRunRows.push({ userId, from: previousScore, to: newScore, delta, tier: result.tier });

    stats.processed++;
    if (delta !== null && delta !== 0) stats.changed++;
    return;
  }

  // --execute path
  // 1. Write pre-backfill sentinel snapshot (idempotent)
  if (previousScore !== null) {
    await writePreBackfillSnapshot(userId, previousScore);
  }

  // 2. Recompute and persist
  const result = await computeAndPersistScore(userId, {
    skipCache,
    reason: 'Phase 3C backfill',
  });

  const newScore = result.score;
  const delta = previousScore !== null ? newScore - previousScore : null;

  if (verbose || (delta !== null && Math.abs(delta) > 0)) {
    const deltaStr = delta !== null ? `${delta >= 0 ? '+' : ''}${delta}` : 'new';
    console.log(`  ${userId}  ${previousScore ?? '—'} → ${newScore}  (Δ ${deltaStr})  [${result.tier}]`);
  }

  if (delta !== null && Math.abs(delta) >= WARN_DELTA_THRESHOLD) {
    stats.warnCount++;
    console.warn(`  WARN  large delta  ${userId}  ${previousScore} → ${newScore}  (Δ ${delta})`);
  }

  stats.processed++;
  if (delta !== null && delta !== 0) stats.changed++;
}

// ── Dry-run report ────────────────────────────────────────────────────────────

function printDryRunReport(totalUsers: number, elapsedMs: number): void {
  console.log('');
  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log('│  Circle Score Backfill Dry-Run Report                       │');
  console.log('└─────────────────────────────────────────────────────────────┘');

  // Random samples
  console.log('');
  console.log(`── Random samples (up to ${SAMPLE_COUNT}) ──`);
  const samples = shuffleInPlace([...dryRunRows]).slice(0, SAMPLE_COUNT);
  for (const r of samples) {
    const deltaStr = r.delta !== null ? `${r.delta >= 0 ? '+' : ''}${r.delta}` : 'new';
    console.log(`  ${r.userId}  ${r.from ?? '—'} → ${r.to}  (Δ ${deltaStr})  [${r.tier}]`);
  }

  // All large-delta users (|delta| > 200)
  const largeDelta = dryRunRows.filter((r) => r.delta !== null && Math.abs(r.delta) > LARGE_DELTA_THRESHOLD);
  if (largeDelta.length > 0) {
    console.log('');
    console.log(`── |Δ| > ${LARGE_DELTA_THRESHOLD} — ALL ${largeDelta.length} users ──`);
    for (const r of largeDelta) {
      const sign = (r.delta ?? 0) >= 0 ? '+' : '';
      console.warn(`  LARGE  ${r.userId}  ${r.from} → ${r.to}  (Δ ${sign}${r.delta})  [${r.tier}]`);
    }
  }

  // Time and DB-load estimates
  const msPerUser = totalUsers > 0 ? elapsedMs / totalUsers : 0;
  const batches = Math.ceil(totalUsers / BATCH_SIZE);
  const pauseMs = batches * BATCH_PAUSE_MS;
  const estTotalSec = Math.round((msPerUser * totalUsers + pauseMs) / 1000);

  // Per user in execute mode: pre-backfill snapshot write + compute writes
  // Pre-backfill: 1 SELECT + 1 INSERT
  // Compute: ~6 queries (user, contribs, members, rounds, vouches, invites) + 1 transaction (snapshot upsert + score event + user update)
  const estDbOps = totalUsers * (2 + 7 + 3);

  console.log('');
  console.log('── Estimates for real run ──');
  console.log(`  Users in scope  : ${totalUsers}`);
  console.log(`  Batches         : ${batches} × ${BATCH_SIZE}`);
  console.log(`  ~ms/user        : ${msPerUser.toFixed(1)} ms`);
  console.log(`  Est. elapsed    : ~${estTotalSec}s (incl. ${pauseMs / 1000}s batch pauses)`);
  console.log(`  Est. DB ops     : ~${estDbOps} (pre-snapshot + score queries + write transaction)`);
  console.log('');
  console.log('  To execute: pnpm -C apps/api tsx src/scripts/backfillCircleScores.ts --execute');
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('Circle Score Backfill — Sub-phase 3C');
  console.log('─'.repeat(60));
  if (dryRun) {
    console.log('  MODE: DRY RUN — nothing will be written');
  } else {
    console.log('  MODE: EXECUTE — changes WILL be persisted');
    console.log(`  Pre-backfill hash: ${PRE_BACKFILL_HASH}`);
  }
  if (skipCache) console.log('  FLAG: --force — snapshot cache bypassed');
  if (verbose) console.log('  FLAG: --verbose');
  if (userLimit !== Infinity) console.log(`  FLAG: --limit ${userLimit}`);
  console.log('');

  const totalUsers = await prisma.user.count({ where: { suspendedAt: null } });
  const effectiveTotal = Math.min(totalUsers, userLimit);
  console.log(`  ${totalUsers} active users found — processing up to ${effectiveTotal}`);
  console.log('');

  let cursor: string | undefined;
  let batchIndex = 0;
  const startMs = Date.now();

  outer: while (true) {
    const users = await prisma.user.findMany({
      where: { suspendedAt: null },
      select: { id: true, currentScore: true },
      take: BATCH_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });

    if (users.length === 0) break;

    batchIndex++;
    const batchStart = (batchIndex - 1) * BATCH_SIZE + 1;
    const batchEnd = Math.min(batchStart + users.length - 1, effectiveTotal);
    console.log(
      `Batch ${String(batchIndex).padStart(4)}  users ${String(batchStart).padStart(6)}–${String(batchEnd).padStart(6)} of ${effectiveTotal}`,
    );

    for (const user of users) {
      if (stats.processed + stats.errors >= userLimit) break outer;

      try {
        await processUser(user.id, user.currentScore);
      } catch (err) {
        stats.errors++;
        console.error(`  ERROR  ${user.id}:`, (err as Error).message);
      }
    }

    cursor = users[users.length - 1].id;

    if (users.length === BATCH_SIZE) {
      await sleep(BATCH_PAUSE_MS);
    }
  }

  const elapsedMs = Date.now() - startMs;

  // Summary
  console.log('');
  console.log('─'.repeat(60));
  console.log('Summary');
  console.log(`  Processed  : ${stats.processed}`);
  console.log(`  Changed    : ${stats.changed}`);
  console.log(`  Errors     : ${stats.errors}`);
  if (!dryRun) {
    console.log(`  Warned (|Δ|>${WARN_DELTA_THRESHOLD}) : ${stats.warnCount}`);
  }

  if (dryRun) {
    printDryRunReport(effectiveTotal, elapsedMs);
  } else {
    console.log('');
    console.log('Backfill complete.');
    console.log(`  Pre-backfill snapshots written with hash prefix 'pre_backfill_'`);
    console.log('  To roll back: restore User.currentScore from pre-backfill snapshots');
    console.log('  (see docs/circle-score-migration-v2.md — ROLLBACK section)');
  }

  console.log('');
}

main()
  .catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
