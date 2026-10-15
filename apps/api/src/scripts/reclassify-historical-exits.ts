/**
 * reclassify-historical-exits.ts
 *
 * Re-runs the exit classifier over every GroupMember that already has an
 * exitType set (i.e., was classified before Sub-phase 3B was deployed).
 *
 * Usage:
 *   # Dry run — default; shows what would change, writes nothing:
 *   pnpm -C apps/api tsx src/scripts/reclassify-historical-exits.ts
 *
 *   # Real run — commits all classification changes:
 *   pnpm -C apps/api tsx src/scripts/reclassify-historical-exits.ts --execute
 *
 * Flags:
 *   --execute   Persist classification changes (dry-run is the default).
 *   --verbose   Print every member processed, not just those that change.
 *   --limit N   Stop after processing N members.
 *
 * Dry-run output includes:
 *   • Full old→new distribution table.
 *   • Up to 10 random sample rows (member ID, old type, new type, Δ penalty).
 *   • ALL members where |penalty delta| > 200 — listed individually.
 *   • Time estimate and DB-load estimate for the real run.
 *
 * Behaviour:
 *   • Processes in batches of 100 with a 500 ms pause between batches.
 *   • Uses classifyAndPersistExit under the hood, which is idempotent.
 *   • Individual member errors are logged but do not abort the batch.
 */

import { PrismaClient } from '@prisma/client';
import { classifyAndPersistExit } from '../services/exitClassification/service.js';
import { classifyExit } from '../services/exitClassification/classifier.js';
import { NO_CLASSIFICATION, PENALTIES } from '../services/exitClassification/types.js';
import type { ClassificationInput } from '../services/exitClassification/types.js';

// ── Config ────────────────────────────────────────────────────────────────────

const BATCH_SIZE = 100;
const BATCH_PAUSE_MS = 500;
/** Warn for penalty changes larger than this in either direction. */
const LARGE_DELTA_THRESHOLD = 200;
/** Rows shown as random samples in dry-run output. */
const SAMPLE_COUNT = 10;

// ── CLI flags ─────────────────────────────────────────────────────────────────

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
const dryRun = !execute;
const verbose = args.has('--verbose');

let memberLimit = Infinity;
const limitIdx = process.argv.indexOf('--limit');
if (limitIdx !== -1) {
  const n = parseInt(process.argv[limitIdx + 1] ?? '', 10);
  if (Number.isFinite(n) && n > 0) memberLimit = n;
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

// ── Classification preview helpers ────────────────────────────────────────────

/**
 * Load the ClassificationInput for a single GroupMember (same projection used
 * by classifyAndPersistExit, extracted here so dry-run can call classifyExit
 * without writing).
 */
async function loadInputForMember(memberId: string, now: Date): Promise<ClassificationInput | null> {
  const row = await prisma.groupMember.findUnique({
    where: { id: memberId },
    include: {
      group: {
        include: {
          rounds: { orderBy: { roundNumber: 'asc' } },
        },
      },
    },
  });
  if (!row) return null;

  const contributions = await prisma.contribution.findMany({
    where: {
      contributorId: row.userId,
      round: { groupId: row.groupId },
    },
    include: { round: { select: { dueDate: true } } },
  });

  const communications = await prisma.communicationEvent.findMany({
    where: { userId: row.userId, groupId: row.groupId },
    orderBy: { createdAt: 'asc' },
  });

  return {
    member: {
      id: row.id,
      groupId: row.groupId,
      userId: row.userId,
      status: row.status as 'active' | 'removed',
      payoutPosition: row.payoutPosition,
      joinedAt: row.joinedAt,
      leftAt: row.leftAt,
      payoutReceivedAt: row.payoutReceivedAt,
      exitType: row.exitType as import('../services/exitClassification/types.js').MemberExitType | null,
      exitPenaltyApplied: row.exitPenaltyApplied,
    },
    group: {
      id: row.group.id,
      frequency: row.group.frequency as import('../services/exitClassification/types.js').GroupFrequency,
      pausedAt: row.group.pausedAt,
    },
    payments: contributions.map((c) => ({
      id: c.id,
      dueDate: c.round.dueDate!,
      paidAt: c.paidAt,
      status: c.status as import('../services/exitClassification/types.js').ContributionStatus,
      groupPausedAt: row.group.pausedAt,
    })),
    rounds: row.group.rounds
      .filter((r) => r.dueDate !== null && r.recipientId !== null)
      .map((r) => ({
        id: r.id,
        roundNumber: r.roundNumber,
        recipientId: r.recipientId!,
        dueDate: r.dueDate!,
        status: r.status as 'pending' | 'active' | 'completed' | 'forfeited',
      })),
    communications: communications.map((c) => ({
      id: c.id,
      userId: c.userId,
      groupId: c.groupId,
      type: c.type as import('../services/exitClassification/types.js').CommunicationType,
      createdAt: c.createdAt,
    })),
    now,
  };
}

// ── Stats ─────────────────────────────────────────────────────────────────────

interface MemberRow {
  id: string;
  userId: string;
  oldExitType: string;
  newExitType: string | null; // null = NO_CLASSIFICATION
  oldPenalty: number;
  newPenalty: number;
  delta: number; // newPenalty - oldPenalty (negative = improvement)
}

const stats = {
  processed: 0,
  changed: 0,
  unchanged: 0,
  errors: 0,
};

/** old_exit_type → new_exit_type → count */
const distribution = new Map<string, Map<string, number>>();

/** All individual rows (for sampling + large-delta reporting). */
const allRows: MemberRow[] = [];

function recordDistribution(oldType: string, newType: string): void {
  if (!distribution.has(oldType)) distribution.set(oldType, new Map());
  const inner = distribution.get(oldType)!;
  inner.set(newType, (inner.get(newType) ?? 0) + 1);
}

// ── Core ──────────────────────────────────────────────────────────────────────

async function processMember(memberId: string, currentExitType: string, currentPenalty: number): Promise<void> {
  const now = new Date();

  if (dryRun) {
    const input = await loadInputForMember(memberId, now);
    if (!input) {
      stats.errors++;
      return;
    }

    const result = classifyExit(input);
    const newExitType = result === NO_CLASSIFICATION ? null : result.exitType;
    const newPenalty = result === NO_CLASSIFICATION ? 0 : result.penalty;
    const delta = newPenalty - currentPenalty;
    const changed = newExitType !== currentExitType || delta !== 0;

    recordDistribution(currentExitType, newExitType ?? 'NO_CLASSIFICATION');

    const row: MemberRow = {
      id: memberId,
      userId: input.member.userId,
      oldExitType: currentExitType,
      newExitType,
      oldPenalty: currentPenalty,
      newPenalty,
      delta,
    };
    allRows.push(row);

    if (verbose || changed) {
      const typeChange = `${currentExitType} → ${newExitType ?? 'NONE'}`;
      const penaltyChange = delta !== 0 ? `  Δpenalty=${delta >= 0 ? '+' : ''}${delta}` : '';
      console.log(`  [DRY] ${memberId}  ${typeChange}${penaltyChange}`);
    }

    stats.processed++;
    if (changed) stats.changed++;
    else stats.unchanged++;
    return;
  }

  // --execute path
  try {
    await classifyAndPersistExit(memberId);
    stats.processed++;
    stats.changed++; // classifyAndPersistExit is idempotent; count as processed
    if (verbose) {
      console.log(`  [OK] ${memberId}  ${currentExitType}`);
    }
  } catch (err) {
    stats.errors++;
    console.error(`  ERROR  ${memberId}:`, (err as Error).message);
  }
}

// ── Dry-run report ────────────────────────────────────────────────────────────

function printDryRunReport(totalMembers: number, elapsedMs: number): void {
  console.log('');
  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log('│  Exit Re-classification Dry-Run Report                      │');
  console.log('└─────────────────────────────────────────────────────────────┘');
  console.log('');

  // Distribution table
  const sortedOld = [...distribution.keys()].sort();
  const allNewTypes = new Set<string>();
  for (const inner of distribution.values()) {
    for (const k of inner.keys()) allNewTypes.add(k);
  }
  const sortedNew = [...allNewTypes].sort();

  const colW = 28;
  const numW = 8;

  const header =
    'OLD EXIT TYPE'.padEnd(colW) +
    sortedNew.map((t) => t.slice(0, numW).padStart(numW)).join('') +
    '  TOTAL';
  console.log(header);
  console.log('─'.repeat(header.length));

  for (const oldType of sortedOld) {
    const inner = distribution.get(oldType)!;
    const rowTotal = [...inner.values()].reduce((s, v) => s + v, 0);
    const row =
      oldType.padEnd(colW) +
      sortedNew.map((t) => String(inner.get(t) ?? 0).padStart(numW)).join('') +
      `  ${rowTotal}`;
    console.log(row);
  }
  console.log('─'.repeat(header.length));
  const totals = sortedNew.map((t) => {
    let sum = 0;
    for (const inner of distribution.values()) sum += inner.get(t) ?? 0;
    return String(sum).padStart(numW);
  });
  console.log('TOTAL'.padEnd(colW) + totals.join('') + `  ${allRows.length}`);

  // Random samples
  console.log('');
  console.log(`── Random samples (up to ${SAMPLE_COUNT}) ──`);
  const samples = shuffleInPlace([...allRows]).slice(0, SAMPLE_COUNT);
  for (const r of samples) {
    const penStr = r.delta !== 0 ? `  Δpenalty=${r.delta >= 0 ? '+' : ''}${r.delta}` : '';
    console.log(`  ${r.id}  ${r.oldExitType} → ${r.newExitType ?? 'NONE'}${penStr}`);
  }

  // Large-delta users (ALL)
  const largeDelta = allRows.filter((r) => Math.abs(r.delta) > LARGE_DELTA_THRESHOLD);
  if (largeDelta.length > 0) {
    console.log('');
    console.log(`── |Δpenalty| > ${LARGE_DELTA_THRESHOLD} (ALL ${largeDelta.length} users) ──`);
    for (const r of largeDelta) {
      const sign = r.delta >= 0 ? '+' : '';
      console.log(`  WARN  ${r.userId}  ${r.oldExitType} → ${r.newExitType ?? 'NONE'}  Δ=${sign}${r.delta}`);
    }
  }

  // Time and DB-load estimates
  const msPerMember = totalMembers > 0 ? elapsedMs / totalMembers : 0;
  const estTotalMs = msPerMember * totalMembers;
  const batches = Math.ceil(totalMembers / BATCH_SIZE);
  const pauseMs = batches * BATCH_PAUSE_MS;
  const estTotalSec = Math.round((estTotalMs + pauseMs) / 1000);

  console.log('');
  console.log('── Estimates for real run ──');
  console.log(`  Members in scope : ${totalMembers}`);
  console.log(`  Batches          : ${batches} × ${BATCH_SIZE}`);
  console.log(`  ~ms/member       : ${msPerMember.toFixed(1)} ms`);
  console.log(`  Est. elapsed     : ~${estTotalSec}s (incl. ${pauseMs / 1000}s batch pauses)`);
  console.log(`  DB write ops     : ~${stats.changed * 4} (GroupMember + ScoreEvent + User + AuditLog per change)`);
  console.log('');
  console.log('  To execute: pnpm -C apps/api tsx src/scripts/reclassify-historical-exits.ts --execute');
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('');
  console.log('Exit Re-classification Script');
  console.log('─'.repeat(60));
  if (dryRun) {
    console.log('  MODE: DRY RUN — nothing will be written');
  } else {
    console.log('  MODE: EXECUTE — changes WILL be persisted');
  }
  if (verbose) console.log('  FLAG: --verbose');
  if (memberLimit !== Infinity) console.log(`  FLAG: --limit ${memberLimit}`);
  console.log('');

  // Count members in scope
  const totalMembers = await prisma.groupMember.count({
    where: { exitType: { not: null } },
  });
  const effectiveTotal = Math.min(totalMembers, memberLimit);
  console.log(`  ${totalMembers} classified GroupMembers found — processing up to ${effectiveTotal}`);
  console.log('');

  let cursor: string | undefined;
  let batchIndex = 0;
  const startMs = Date.now();

  outer: while (true) {
    const members = await prisma.groupMember.findMany({
      where: { exitType: { not: null } },
      select: {
        id: true,
        userId: true,
        exitType: true,
        exitPenaltyApplied: true,
      },
      take: BATCH_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });

    if (members.length === 0) break;

    batchIndex++;
    const batchStart = (batchIndex - 1) * BATCH_SIZE + 1;
    const batchEnd = Math.min(batchStart + members.length - 1, effectiveTotal);
    console.log(`Batch ${String(batchIndex).padStart(4)}  members ${String(batchStart).padStart(6)}–${String(batchEnd).padStart(6)} of ${effectiveTotal}`);

    for (const member of members) {
      if (stats.processed + stats.errors >= memberLimit) break outer;

      try {
        await processMember(
          member.id,
          member.exitType!,
          member.exitPenaltyApplied,
        );
      } catch (err) {
        stats.errors++;
        console.error(`  ERROR  ${member.id}:`, (err as Error).message);
      }
    }

    cursor = members[members.length - 1].id;

    if (members.length === BATCH_SIZE) {
      await sleep(BATCH_PAUSE_MS);
    }
  }

  const elapsedMs = Date.now() - startMs;

  // Summary
  console.log('');
  console.log('─'.repeat(60));
  console.log('Summary');
  console.log(`  Processed  : ${stats.processed}`);
  if (dryRun) {
    console.log(`  Would change : ${stats.changed}`);
    console.log(`  Unchanged  : ${stats.unchanged}`);
  } else {
    console.log(`  Reclassified : ${stats.changed}`);
  }
  console.log(`  Errors     : ${stats.errors}`);

  if (dryRun) {
    printDryRunReport(effectiveTotal, elapsedMs);
  }
}

main()
  .catch((err) => {
    console.error('Reclassification script failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
