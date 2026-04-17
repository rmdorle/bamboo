/**
 * Phase 2 backfill script
 *
 * Run ONCE after applying migration 20260416190000_circle_score_phase2.
 * The migration added 'missed' and 'cured' to ContributionStatus but cannot
 * backfill those values in the same transaction (PG enum visibility constraint).
 * This script runs in a fresh connection after the migration commits.
 *
 * Usage:
 *   pnpm -C apps/api tsx src/scripts/backfillPhase2.ts
 *
 * What it does:
 *   1. pending contributions in rounds whose dueDate is in the past → missed
 *   2. confirmed contributions where cureTimeHours IS NOT NULL → cured
 *      (these were late payments that used to be inferred; now explicit)
 *
 * Idempotent: safe to run more than once.
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Phase 2 backfill starting…');

  // ---- 1. pending → missed --------------------------------------------------
  // A contribution is "missed" when its round's due date has passed and
  // payment is still pending. Use a 24-hour grace window past the due date.
  const graceCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const missedResult = await prisma.$executeRaw`
    UPDATE contributions c
    SET status = 'missed'::"ContributionStatus"
    FROM susu_rounds r
    WHERE c."roundId" = r.id
      AND c.status    = 'pending'::"ContributionStatus"
      AND r."dueDate" < ${graceCutoff}
  `;

  console.log(`  pending → missed: ${missedResult} rows updated`);

  // ---- 2. confirmed → cured -------------------------------------------------
  // A contribution is "cured" when it was confirmed late.
  // We use cureTimeHours IS NOT NULL as the signal — this field was written
  // by the payment classification job for late payments.
  const curedResult = await prisma.$executeRaw`
    UPDATE contributions
    SET status = 'cured'::"ContributionStatus"
    WHERE status          = 'confirmed'::"ContributionStatus"
      AND "cureTimeHours" IS NOT NULL
  `;

  console.log(`  confirmed → cured: ${curedResult} rows updated`);

  console.log('Phase 2 backfill complete.');
}

main()
  .catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
