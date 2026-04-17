// ============================================================================
// Exit Classification Cron Job
//
// Runs every 30 minutes.  Finds all GroupMembers that need (re-)classification:
//
//   - payoutReceivedAt IS NOT NULL  → received payout, post-payout clock running
//   - OR leftAt IS NOT NULL          → formally removed, needs classification
//   - AND (
//       exitClassifiedAt IS NULL     → never classified
//       OR exitType IN (
//           'post_payout_warning',
//           'post_payout_drift'      → in a reversible state that may need upgrade
//         )
//     )
//
// Processes in batches of 50.  Errors on individual members are logged but
// do not abort the batch.
//
// Performance target: < 5 minutes at 10,000 active members.
// With 50-member batches that call classifyAndPersistExit (≈ 3 DB round-trips
// + 1 transaction), worst case ≈ 10000/50 × ~50ms = 10 seconds.
// ============================================================================

import cron from 'node-cron';
import { prisma } from '../../lib/prisma.js';
import { classifyAndPersistExit } from './service.js';

const BATCH_SIZE = 50;
const POLL_CRON  = '0 */30 * * * *'; // every 30 minutes (second-level node-cron)

let isRunning = false;

/**
 * Fetch the next batch of GroupMember IDs that need classification or
 * re-classification.
 */
async function claimBatch(): Promise<Array<{ id: string }>> {
  return prisma.groupMember.findMany({
    where: {
      OR: [
        { payoutReceivedAt: { not: null } },
        { leftAt: { not: null } },
      ],
      AND: [
        {
          OR: [
            { exitClassifiedAt: null },
            {
              exitType: {
                in: ['post_payout_warning', 'post_payout_drift'],
              },
            },
          ],
        },
      ],
    },
    select: { id: true },
    take: BATCH_SIZE,
    orderBy: { joinedAt: 'asc' }, // stable ordering — oldest members first
  });
}

async function runTick(): Promise<void> {
  if (isRunning) return;
  isRunning = true;

  const stats = { classified_new: 0, upgraded: 0, reversed: 0, errors: 0 };

  try {
    const batch = await claimBatch();
    if (batch.length === 0) return;

    console.log(`[exitClassification cron] processing ${batch.length} members`);

    await Promise.allSettled(
      batch.map(async ({ id }) => {
        try {
          await classifyAndPersistExit(id);
          stats.classified_new++;
        } catch (err) {
          stats.errors++;
          console.error(`[exitClassification cron] failed for member=${id}:`, (err as Error).message);
        }
      }),
    );

    console.log(
      `[exitClassification cron] done — classified=${stats.classified_new} errors=${stats.errors}`,
    );
  } catch (err) {
    console.error('[exitClassification cron] tick error:', (err as Error).message);
  } finally {
    isRunning = false;
  }
}

/** Start the exit classification cron. Returns the task for shutdown. */
export function startExitClassificationCron(): ReturnType<typeof cron.schedule> {
  const task = cron.schedule(POLL_CRON, () => {
    runTick().catch((err) => {
      console.error('[exitClassification cron] unhandled error:', err);
    });
  });

  console.log('[exitClassification cron] started (polling every 30 min)');
  return task;
}
