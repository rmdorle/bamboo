// ============================================================================
// scoreRecompute.enqueue — enqueue a Circle Score recomputation for a user.
//
// Design constraints:
//   - At most ONE pending job per user (partial unique index enforces this).
//   - If a pending job already exists, raise its priority if the new request
//     is higher-priority. Lower-priority requests for an already-queued user
//     are silently dropped.
//   - Never throws: enqueue failures must not take down the caller's primary
//     operation (payment confirm, KYC approval, etc.).
//
// Priority scale: 1 (lowest) → 10 (highest).
//   5  — default (contribution confirmed, group event)
//   7  — user-initiated recompute via API
//   10 — KYC approved or user suspended
// ============================================================================

import { prisma } from "../lib/prisma.js";

export interface EnqueueOptions {
  /** Priority 1–10. Higher wins when raising an existing pending job. */
  priority?: number;
  /** Human-readable reason stored in ScoreEvent on completion. */
  reason?: string;
}

export type EnqueueResult = 'created' | 'raised' | 'noop' | 'error';

/**
 * Enqueue a score recomputation for `userId`.
 *
 * Never throws. Returns:
 *   'created' — new pending job inserted.
 *   'raised'  — existing pending job had priority bumped.
 *   'noop'    — existing pending job at equal or higher priority; unchanged.
 *   'error'   — unexpected DB error; logged but swallowed.
 */
export async function enqueueScoreRecompute(
  userId: string,
  options: EnqueueOptions = {},
): Promise<EnqueueResult> {
  const priority = options.priority ?? 5;
  const reason = options.reason ?? 'event_triggered';

  try {
    // Single atomic upsert using the partial unique index.
    // ON CONFLICT targets the partial index (userId WHERE status='pending').
    // GREATEST() keeps the higher priority; reason updates when priority wins.
    // xmax = 0 means the row was inserted, not updated (Postgres idiom).
    // The id must be supplied here: Prisma's @default(uuid()) is client-side
    // only, so raw SQL gets no default and a NULL id fails the insert.
    const rows = await prisma.$queryRaw<Array<{ inserted: boolean; old_priority: number | null }>>`
      INSERT INTO "score_recompute_jobs" ("id", "userId", "priority", "reason")
      VALUES (gen_random_uuid(), ${userId}::uuid, ${priority}::int, ${reason}::text)
      ON CONFLICT ("userId") WHERE "status" = 'pending'
      DO UPDATE
        SET "priority" = GREATEST(EXCLUDED."priority", "score_recompute_jobs"."priority"),
            "reason"   = CASE
                           WHEN EXCLUDED."priority" >= "score_recompute_jobs"."priority"
                           THEN EXCLUDED."reason"
                           ELSE "score_recompute_jobs"."reason"
                         END
      RETURNING
        (xmax = 0) AS inserted,
        (SELECT srj."priority"
           FROM "score_recompute_jobs" srj
          WHERE srj."userId" = ${userId}::uuid AND srj."status" = 'pending'
          LIMIT 1) AS old_priority
    `;

    const row = rows[0];
    if (!row) return 'noop';
    if (row.inserted) return 'created';
    if (row.old_priority !== null && priority > row.old_priority) return 'raised';
    return 'noop';
  } catch (err) {
    console.error('[scoreRecompute.enqueue] failed for user', userId, err);
    return 'error';
  }
}
