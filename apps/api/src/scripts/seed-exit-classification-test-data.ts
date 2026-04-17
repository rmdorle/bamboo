/**
 * seed-exit-classification-test-data.ts
 *
 * Seeds synthetic data that exercises every exit-classification path so both
 * the reclassify and backfill scripts can be validated against real data.
 *
 * WRITES TO THE DATABASE.  Requires --execute to run.  Refuses to run against
 * any DATABASE_URL that contains the word "prod".
 *
 * Usage:
 *   # Dry listing — print scenario table, write nothing:
 *   pnpm -C apps/api tsx src/scripts/seed-exit-classification-test-data.ts
 *
 *   # Seed the database:
 *   pnpm -C apps/api tsx src/scripts/seed-exit-classification-test-data.ts --execute
 *
 *   # Tear down all seeded rows (useful for re-runs):
 *   pnpm -C apps/api tsx src/scripts/seed-exit-classification-test-data.ts --teardown
 *
 * After seeding, run:
 *   npx tsx src/scripts/reclassify-historical-exits.ts          # dry-run
 *   npx tsx src/scripts/backfillCircleScores.ts                 # dry-run
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SCENARIO TABLE
 * ─────────────────────────────────────────────────────────────────────────────
 *  Tag    | Pre-set exitType     | Expected after reclassify
 * --------|----------------------|----------------------------------------
 *  U01    | noticed_pre_payout   | noticed_pre_payout   (no change)
 *  U02    | silent_pre_payout    | silent_pre_payout    (no change)
 *  U03    | clean_post_payout    | clean_post_payout    (no change)
 *  U04    | (none — active)      | NO_CLASSIFICATION    (not in reclassify scope)
 *  U05    | post_payout_warning  | post_payout_warning  (no change)
 *  U06    | post_payout_drift    | post_payout_drift    (no change)
 *  U07    | post_payout_drift    | post_payout_WARNING  ← downgrade via organizer_report
 *  U08    | post_payout_ghost    | post_payout_ghost    (no change)
 *  U09    | post_payout_ghost    | post_payout_ghost    (no change — silence threshold)
 *  U10    | post_payout_warning  | NO_CLASSIFICATION    ← reversal: miss was cured
 *  U11    | post_payout_drift    | post_payout_WARNING  ← downgrade: first miss cured
 * ─────────────────────────────────────────────────────────────────────────────
 * Groups:
 *   monthly_seed   — U01–U04, U08, U09        (monthly, $100, Oct 2025–Apr 2026)
 *   biweekly_seed  — U05, U06, U07            (biweekly, $50, Jan–Apr 2026)
 *   weekly_seed    — U10, U11                 (weekly, $25, Mar–Apr 2026)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { PrismaClient } from '@prisma/client';

// ── Safety guards ─────────────────────────────────────────────────────────────

const DB_URL = process.env.DATABASE_URL ?? '';
if (/prod/i.test(DB_URL)) {
  console.error('ERROR: DATABASE_URL appears to be a production database. Refusing to seed.');
  process.exit(1);
}

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
const teardown = args.has('--teardown');

// ── Constants ─────────────────────────────────────────────────────────────────

/** Prefix on all seeded phone numbers — used to identify and clean up seed rows. */
const SEED_PREFIX = '+1555000';

/** All seed user phone numbers — used for teardown lookup. */
const SEED_PHONES = [
  `${SEED_PREFIX}00`, // admin
  ...Array.from({ length: 11 }, (_, i) => `${SEED_PREFIX}${String(i + 1).padStart(2, '0')}`),
];

// ── Date helpers ──────────────────────────────────────────────────────────────

function d(iso: string): Date { return new Date(iso); }

// Reference dates relative to "today" = 2026-04-17
const CREATED_AT = d('2025-10-01T00:00:00Z'); // 6.5 months ago — avoids cold-start rule

// Monthly group round due dates
const M = {
  R1: d('2025-10-01T00:00:00Z'),
  R2: d('2025-11-01T00:00:00Z'),
  R3: d('2025-12-01T00:00:00Z'),
  R4: d('2026-01-01T00:00:00Z'),
  R5: d('2026-02-01T00:00:00Z'),
  R6: d('2026-03-01T00:00:00Z'), // 47 days ago — > 30 → triggers silence threshold
  R7: d('2026-04-01T00:00:00Z'), // 16 days ago
};

// Biweekly group round due dates
const BW = {
  R1: d('2026-01-08T00:00:00Z'),
  R2: d('2026-01-22T00:00:00Z'),
  R3: d('2026-02-05T00:00:00Z'),
  R4: d('2026-02-19T00:00:00Z'),
  R5: d('2026-03-05T00:00:00Z'),
  R6: d('2026-03-19T00:00:00Z'), // 29 days ago — < 30 ✓
  R7: d('2026-04-02T00:00:00Z'), // 15 days ago — < 30 ✓
};

// Weekly group round due dates
const W = {
  R1: d('2026-03-15T00:00:00Z'),
  R2: d('2026-03-22T00:00:00Z'), // 26 days ago ✓
  R3: d('2026-03-29T00:00:00Z'), // 19 days ago ✓
  R4: d('2026-04-05T00:00:00Z'), // 12 days ago ✓
  R5: d('2026-04-12T00:00:00Z'), // 5 days ago ✓
};

// ── Scenario definitions (what to expect after reclassify) ────────────────────

interface Scenario {
  tag: string;
  description: string;
  preSetExitType: string | null;
  expectedAfterReclassify: string;
  expectedScoreDelta: string; // rough direction for backfill dry-run
}

const SCENARIOS: Scenario[] = [
  {
    tag: 'U01',
    description: 'Left pre-payout with leave_flow 3 days prior',
    preSetExitType: 'noticed_pre_payout',
    expectedAfterReclassify: 'noticed_pre_payout (no change)',
    expectedScoreDelta: 'Negative (dropout penalty -30, decayed)',
  },
  {
    tag: 'U02',
    description: 'Left pre-payout, no communication',
    preSetExitType: 'silent_pre_payout',
    expectedAfterReclassify: 'silent_pre_payout (no change)',
    expectedScoreDelta: 'Negative (dropout penalty -80, decayed)',
  },
  {
    tag: 'U03',
    description: 'Received payout, all post-payout payments on time, left cleanly',
    preSetExitType: 'clean_post_payout',
    expectedAfterReclassify: 'clean_post_payout (no change)',
    expectedScoreDelta: 'Slight negative (-10 clean exit penalty, offset by good payment history)',
  },
  {
    tag: 'U04',
    description: 'Active, never received payout, all payments on time',
    preSetExitType: null,
    expectedAfterReclassify: 'NOT in reclassify scope (exitType IS NULL)',
    expectedScoreDelta: 'Positive or zero (good payments, no exit penalty)',
  },
  {
    tag: 'U05',
    description: '1 missed post-payout payment (recent, no comm)',
    preSetExitType: 'post_payout_warning',
    expectedAfterReclassify: 'post_payout_warning (no change)',
    expectedScoreDelta: 'Negative ~-30 (warning penalty, full weight)',
  },
  {
    tag: 'U06',
    description: '2 consecutive missed post-payout (both recent, no comm)',
    preSetExitType: 'post_payout_drift',
    expectedAfterReclassify: 'post_payout_drift (no change)',
    expectedScoreDelta: 'Negative ~-80 (drift penalty, full weight)',
  },
  {
    tag: 'U07',
    description: '2 consecutive missed, organizer_report covers miss1 → only miss2 uncommunicated',
    preSetExitType: 'post_payout_drift',      // wrong pre-set; should be warning
    expectedAfterReclassify: 'post_payout_WARNING ← downgraded (drift→warning via organizer_report)',
    expectedScoreDelta: 'Negative ~-30 (warning penalty after downgrade)',
  },
  {
    tag: 'U08',
    description: '3 consecutive missed payments (ghost — 3+ rule)',
    preSetExitType: 'post_payout_ghost',
    expectedAfterReclassify: 'post_payout_ghost (no change)',
    expectedScoreDelta: 'Negative ~-200 (ghost penalty, full weight)',
  },
  {
    tag: 'U09',
    description: '1 missed payment 47 days ago, no comm → ghost via silence threshold',
    preSetExitType: 'post_payout_ghost',
    expectedAfterReclassify: 'post_payout_ghost (no change — silence threshold)',
    expectedScoreDelta: 'Negative ~-200 (ghost penalty, full weight)',
  },
  {
    tag: 'U10',
    description: 'Had warning; miss was cured → full reversal to NO_CLASSIFICATION',
    preSetExitType: 'post_payout_warning',    // wrong — miss was cured
    expectedAfterReclassify: 'NO_CLASSIFICATION ← reversed (miss cured)',
    expectedScoreDelta: 'Near zero or positive (no active penalty after cure)',
  },
  {
    tag: 'U11',
    description: 'Had drift (2 misses); first miss cured → downgraded to warning',
    preSetExitType: 'post_payout_drift',      // wrong — should be warning now
    expectedAfterReclassify: 'post_payout_WARNING ← downgraded (drift→warning, first miss cured)',
    expectedScoreDelta: 'Negative ~-30 (warning penalty after downgrade)',
  },
];

// ── Bootstrap ─────────────────────────────────────────────────────────────────

const prisma = new PrismaClient();

// ── Teardown ──────────────────────────────────────────────────────────────────

async function runTeardown(): Promise<void> {
  console.log('\nTearing down seed data...');

  // Find all seeded users
  const users = await prisma.user.findMany({
    where: { phoneNumber: { in: SEED_PHONES } },
    select: { id: true, phoneNumber: true },
  });
  const userIds = users.map((u) => u.id);

  if (userIds.length === 0) {
    console.log('  No seed users found — nothing to tear down.');
    return;
  }

  // Find seeded groups (admin = seed admin)
  const adminId = users.find((u) => u.phoneNumber === `${SEED_PREFIX}00`)?.id;
  const groupIds = adminId
    ? (await prisma.susuGroup.findMany({
        where: { adminId, name: { startsWith: '[SEED]' } },
        select: { id: true },
      })).map((g) => g.id)
    : [];

  // Delete in dependency order
  if (groupIds.length > 0) {
    await prisma.communicationEvent.deleteMany({ where: { groupId: { in: groupIds } } });
    await prisma.contribution.deleteMany({ where: { round: { groupId: { in: groupIds } } } });
    await prisma.susuRound.deleteMany({ where: { groupId: { in: groupIds } } });
    await prisma.memberAgreement.deleteMany({ where: { groupId: { in: groupIds } } });
    await prisma.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await prisma.susuGroup.deleteMany({ where: { id: { in: groupIds } } });
  }

  await prisma.scoreSnapshot.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.scoreEvent.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  console.log(`  Deleted ${users.length} users, ${groupIds.length} groups, and all related rows.`);
}

// ── Main seed ─────────────────────────────────────────────────────────────────

async function seed(): Promise<void> {
  // ── 1. Admin user ──────────────────────────────────────────────────────────
  const admin = await prisma.user.upsert({
    where: { phoneNumber: `${SEED_PREFIX}00` },
    update: { kycStatus: 'verified', kycVerifiedAt: CREATED_AT },
    create: {
      phoneNumber: `${SEED_PREFIX}00`,
      displayName: '[SEED] Admin',
      createdAt: CREATED_AT,
      currentScore: 600,
      kycStatus: 'verified',
      kycVerifiedAt: CREATED_AT,
    },
  });

  // ── 2. Scenario users ─────────────────────────────────────────────────────
  const users: Record<string, { id: string }> = {};
  for (let i = 1; i <= 11; i++) {
    const tag = `U${String(i).padStart(2, '0')}`;
    const phone = `${SEED_PREFIX}${String(i).padStart(2, '0')}`;
    const user = await prisma.user.upsert({
      where: { phoneNumber: phone },
      update: { kycStatus: 'verified', kycVerifiedAt: CREATED_AT },
      create: {
        phoneNumber: phone,
        displayName: `[SEED] ${tag}`,
        createdAt: CREATED_AT,
        currentScore: 600,
        kycStatus: 'verified',
        kycVerifiedAt: CREATED_AT,
      },
    });
    users[tag] = user;
  }

  // ── 3. Groups ─────────────────────────────────────────────────────────────

  const monthlyGroup = await prisma.susuGroup.create({
    data: {
      name: '[SEED] Monthly Circle',
      adminId: admin.id,
      contributionAmount: 100,
      currency: 'USD',
      frequency: 'monthly',
      maxMembers: 10,
      status: 'active',
      createdAt: CREATED_AT,
    },
  });

  const biweeklyGroup = await prisma.susuGroup.create({
    data: {
      name: '[SEED] Biweekly Circle',
      adminId: admin.id,
      contributionAmount: 50,
      currency: 'USD',
      frequency: 'biweekly',
      maxMembers: 6,
      status: 'active',
      createdAt: CREATED_AT,
    },
  });

  const weeklyGroup = await prisma.susuGroup.create({
    data: {
      name: '[SEED] Weekly Circle',
      adminId: admin.id,
      contributionAmount: 25,
      currency: 'USD',
      frequency: 'weekly',
      maxMembers: 4,
      status: 'active',
      createdAt: d('2026-03-01T00:00:00Z'),
    },
  });

  // ── 4. Rounds ─────────────────────────────────────────────────────────────

  // Monthly rounds R1–R7 (admin is recipient for all)
  const mRounds: Record<string, { id: string }> = {};
  for (const [key, dueDate] of Object.entries(M) as [string, Date][]) {
    const rn = parseInt(key.slice(1));
    const isCompleted = dueDate < d('2026-04-17T00:00:00Z');
    const r = await prisma.susuRound.create({
      data: {
        groupId: monthlyGroup.id,
        roundNumber: rn,
        recipientId: admin.id,
        dueDate,
        completedAt: isCompleted ? dueDate : null,
        totalExpected: 1000, // 10 members × $100
        totalCollected: isCompleted ? 1000 : 0,
        status: isCompleted ? 'completed' : 'active',
      },
    });
    mRounds[key] = r;
  }

  // Biweekly rounds R1–R7
  const bwRounds: Record<string, { id: string }> = {};
  for (const [key, dueDate] of Object.entries(BW) as [string, Date][]) {
    const rn = parseInt(key.slice(1));
    const isCompleted = dueDate < d('2026-04-17T00:00:00Z');
    const r = await prisma.susuRound.create({
      data: {
        groupId: biweeklyGroup.id,
        roundNumber: rn,
        recipientId: admin.id,
        dueDate,
        completedAt: isCompleted ? dueDate : null,
        totalExpected: 300, // 6 members × $50
        totalCollected: isCompleted ? 300 : 0,
        status: isCompleted ? 'completed' : 'active',
      },
    });
    bwRounds[key] = r;
  }

  // Weekly rounds R1–R5
  const wRounds: Record<string, { id: string }> = {};
  for (const [key, dueDate] of Object.entries(W) as [string, Date][]) {
    const rn = parseInt(key.slice(1));
    const isCompleted = dueDate < d('2026-04-17T00:00:00Z');
    const r = await prisma.susuRound.create({
      data: {
        groupId: weeklyGroup.id,
        roundNumber: rn,
        recipientId: admin.id,
        dueDate,
        completedAt: isCompleted ? dueDate : null,
        totalExpected: 100, // 4 members × $25
        totalCollected: isCompleted ? 100 : 0,
        status: isCompleted ? 'completed' : 'active',
      },
    });
    wRounds[key] = r;
  }

  // ── Helper: create a contribution ─────────────────────────────────────────

  type CStatus = 'pending' | 'confirmed' | 'missed' | 'cured' | 'paid_out';

  async function contrib(
    roundId: string,
    userId: string,
    amount: number,
    status: CStatus,
    paidAt?: Date,
    latenessRatio?: number,
    cureTimeHours?: number,
  ) {
    return prisma.contribution.create({
      data: {
        roundId,
        contributorId: userId,
        amount,
        currency: 'USD',
        status,
        paidAt: paidAt ?? null,
        latenessRatio: latenessRatio ?? (status === 'confirmed' || status === 'paid_out' ? 0 : null),
        cureTimeHours: cureTimeHours ?? null,
      },
    });
  }

  // ── Helper: create GroupMember ────────────────────────────────────────────

  type ExitType =
    | 'noticed_pre_payout'
    | 'silent_pre_payout'
    | 'clean_post_payout'
    | 'post_payout_warning'
    | 'post_payout_drift'
    | 'post_payout_ghost'
    | null;

  async function member(opts: {
    groupId: string;
    userId: string;
    position: number;
    status?: 'active' | 'removed';
    joinedAt?: Date;
    leftAt?: Date | null;
    payoutReceivedAt?: Date | null;
    cyclesCompleted?: number;
    exitType?: ExitType;
    exitPenaltyApplied?: number;
    exitClassifiedAt?: Date | null;
  }) {
    const gm = await prisma.groupMember.create({
      data: {
        groupId: opts.groupId,
        userId: opts.userId,
        payoutPosition: opts.status === 'removed' ? null : opts.position,
        status: opts.status ?? 'active',
        joinedAt: opts.joinedAt ?? CREATED_AT,
        leftAt: opts.leftAt ?? null,
        payoutReceivedAt: opts.payoutReceivedAt ?? null,
        cyclesCompleted: opts.cyclesCompleted ?? 0,
        exitType: opts.exitType ?? null,
        exitPenaltyApplied: opts.exitPenaltyApplied ?? 0,
        exitClassifiedAt: opts.exitClassifiedAt ?? (opts.exitType ? new Date() : null),
      },
    });
    await prisma.memberAgreement.create({
      data: {
        memberId: opts.userId,
        groupId: opts.groupId,
        agreementVersion: '1.0',
        agreedAt: opts.joinedAt ?? CREATED_AT,
        ackNonRefundable: true,
        ackNoWithdrawal: true,
        ackPayoutOnTurn: true,
      },
    });
    return gm;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Monthly group scenarios
  // ═══════════════════════════════════════════════════════════════════════════

  // ── U01: noticed_pre_payout ───────────────────────────────────────────────
  // Left Dec 15 with leave_flow 3 days prior. payoutReceivedAt = null.
  await member({
    groupId: monthlyGroup.id, userId: users['U01'].id, position: 1,
    status: 'removed', leftAt: d('2025-12-15T00:00:00Z'),
    exitType: 'noticed_pre_payout', exitPenaltyApplied: 30,
  });
  await contrib(mRounds['R1'].id, users['U01'].id, 100, 'confirmed', M.R1);
  await contrib(mRounds['R2'].id, users['U01'].id, 100, 'confirmed', M.R2);
  await contrib(mRounds['R3'].id, users['U01'].id, 100, 'missed');
  await prisma.communicationEvent.create({
    data: {
      userId: users['U01'].id,
      groupId: monthlyGroup.id,
      type: 'leave_flow',
      createdAt: d('2025-12-12T10:00:00Z'), // 3 days before leftAt
    },
  });

  // ── U02: silent_pre_payout ────────────────────────────────────────────────
  // Left Dec 15, no communication.
  await member({
    groupId: monthlyGroup.id, userId: users['U02'].id, position: 2,
    status: 'removed', leftAt: d('2025-12-15T00:00:00Z'),
    exitType: 'silent_pre_payout', exitPenaltyApplied: 80,
  });
  await contrib(mRounds['R1'].id, users['U02'].id, 100, 'confirmed', M.R1);
  await contrib(mRounds['R2'].id, users['U02'].id, 100, 'confirmed', M.R2);
  await contrib(mRounds['R3'].id, users['U02'].id, 100, 'missed');

  // ── U03: clean_post_payout ────────────────────────────────────────────────
  // Received payout Oct 2025, all post-payout rounds confirmed, left Apr 10.
  await member({
    groupId: monthlyGroup.id, userId: users['U03'].id, position: 3,
    status: 'removed', leftAt: d('2026-04-10T00:00:00Z'),
    payoutReceivedAt: M.R1, cyclesCompleted: 1,
    exitType: 'clean_post_payout', exitPenaltyApplied: 10,
  });
  await contrib(mRounds['R1'].id, users['U03'].id, 100, 'paid_out', M.R1);
  await contrib(mRounds['R2'].id, users['U03'].id, 100, 'confirmed', M.R2);
  await contrib(mRounds['R3'].id, users['U03'].id, 100, 'confirmed', M.R3);
  await contrib(mRounds['R4'].id, users['U03'].id, 100, 'confirmed', M.R4);
  await contrib(mRounds['R5'].id, users['U03'].id, 100, 'confirmed', M.R5);
  await contrib(mRounds['R6'].id, users['U03'].id, 100, 'confirmed', M.R6);
  await contrib(mRounds['R7'].id, users['U03'].id, 100, 'confirmed', M.R7);

  // ── U04: no classification (active, no payout, all on time) ──────────────
  await member({
    groupId: monthlyGroup.id, userId: users['U04'].id, position: 4,
    exitType: null,
  });
  await contrib(mRounds['R1'].id, users['U04'].id, 100, 'confirmed', M.R1);
  await contrib(mRounds['R2'].id, users['U04'].id, 100, 'confirmed', M.R2);
  await contrib(mRounds['R3'].id, users['U04'].id, 100, 'confirmed', M.R3);
  await contrib(mRounds['R4'].id, users['U04'].id, 100, 'confirmed', M.R4);
  await contrib(mRounds['R5'].id, users['U04'].id, 100, 'confirmed', M.R5);
  await contrib(mRounds['R6'].id, users['U04'].id, 100, 'confirmed', M.R6);
  await contrib(mRounds['R7'].id, users['U04'].id, 100, 'pending');

  // ── U08: post_payout_ghost (3+ misses) ───────────────────────────────────
  // Payout Oct 2025, then R2/R3/R4 all missed (5+ months ago → silence threshold
  // also fires, but 3-miss rule supersedes).
  await member({
    groupId: monthlyGroup.id, userId: users['U08'].id, position: 5,
    payoutReceivedAt: M.R1, cyclesCompleted: 1,
    exitType: 'post_payout_ghost', exitPenaltyApplied: 200,
  });
  await contrib(mRounds['R1'].id, users['U08'].id, 100, 'paid_out', M.R1);
  await contrib(mRounds['R2'].id, users['U08'].id, 100, 'missed');
  await contrib(mRounds['R3'].id, users['U08'].id, 100, 'missed');
  await contrib(mRounds['R4'].id, users['U08'].id, 100, 'missed');
  await contrib(mRounds['R5'].id, users['U08'].id, 100, 'pending');
  await contrib(mRounds['R6'].id, users['U08'].id, 100, 'pending');
  await contrib(mRounds['R7'].id, users['U08'].id, 100, 'pending');

  // ── U09: post_payout_ghost (silence threshold — 1 miss, 47 days ago) ─────
  // Payout Oct 2025. All confirmed until R6 (Mar 1 = 47 days ago). R6 missed,
  // no comm → silence threshold fires (47 > 30).
  await member({
    groupId: monthlyGroup.id, userId: users['U09'].id, position: 6,
    payoutReceivedAt: M.R1, cyclesCompleted: 1,
    exitType: 'post_payout_ghost', exitPenaltyApplied: 200,
  });
  await contrib(mRounds['R1'].id, users['U09'].id, 100, 'paid_out', M.R1);
  await contrib(mRounds['R2'].id, users['U09'].id, 100, 'confirmed', M.R2);
  await contrib(mRounds['R3'].id, users['U09'].id, 100, 'confirmed', M.R3);
  await contrib(mRounds['R4'].id, users['U09'].id, 100, 'confirmed', M.R4);
  await contrib(mRounds['R5'].id, users['U09'].id, 100, 'confirmed', M.R5);
  await contrib(mRounds['R6'].id, users['U09'].id, 100, 'missed'); // 47 days ago → silence
  await contrib(mRounds['R7'].id, users['U09'].id, 100, 'pending');

  // ═══════════════════════════════════════════════════════════════════════════
  // Biweekly group scenarios
  // ═══════════════════════════════════════════════════════════════════════════

  // ── U05: post_payout_warning (1 recent miss, no comm) ────────────────────
  // Payout Jan 8. R2–R5 confirmed. R6 (Mar 19 = 29 days ago) missed. R7 pending.
  await member({
    groupId: biweeklyGroup.id, userId: users['U05'].id, position: 1,
    payoutReceivedAt: BW.R1, cyclesCompleted: 1,
    exitType: 'post_payout_warning', exitPenaltyApplied: 30,
  });
  await contrib(bwRounds['R1'].id, users['U05'].id, 50, 'paid_out', BW.R1);
  await contrib(bwRounds['R2'].id, users['U05'].id, 50, 'confirmed', BW.R2);
  await contrib(bwRounds['R3'].id, users['U05'].id, 50, 'confirmed', BW.R3);
  await contrib(bwRounds['R4'].id, users['U05'].id, 50, 'confirmed', BW.R4);
  await contrib(bwRounds['R5'].id, users['U05'].id, 50, 'confirmed', BW.R5);
  await contrib(bwRounds['R6'].id, users['U05'].id, 50, 'missed'); // 29 days ago
  await contrib(bwRounds['R7'].id, users['U05'].id, 50, 'pending');

  // ── U06: post_payout_drift (2 consecutive recent misses, no comm) ─────────
  // R6 (Mar 19) and R7 (Apr 2) both missed. Both within 30 days.
  await member({
    groupId: biweeklyGroup.id, userId: users['U06'].id, position: 2,
    payoutReceivedAt: BW.R1, cyclesCompleted: 1,
    exitType: 'post_payout_drift', exitPenaltyApplied: 80,
  });
  await contrib(bwRounds['R1'].id, users['U06'].id, 50, 'paid_out', BW.R1);
  await contrib(bwRounds['R2'].id, users['U06'].id, 50, 'confirmed', BW.R2);
  await contrib(bwRounds['R3'].id, users['U06'].id, 50, 'confirmed', BW.R3);
  await contrib(bwRounds['R4'].id, users['U06'].id, 50, 'confirmed', BW.R4);
  await contrib(bwRounds['R5'].id, users['U06'].id, 50, 'confirmed', BW.R5);
  await contrib(bwRounds['R6'].id, users['U06'].id, 50, 'missed'); // 29 days ago
  await contrib(bwRounds['R7'].id, users['U06'].id, 50, 'missed'); // 15 days ago

  // ── U07: pre-set drift, organizer_report covers miss1 → reclassify→warning
  // R6 (Mar 19) missed BUT organizer_report between R6 and R7 covers it.
  // R7 (Apr 2) also missed, no comm → 1 trailing uncommunicated miss → warning.
  await member({
    groupId: biweeklyGroup.id, userId: users['U07'].id, position: 3,
    payoutReceivedAt: BW.R1, cyclesCompleted: 1,
    exitType: 'post_payout_drift',  // intentionally wrong pre-set
    exitPenaltyApplied: 80,
  });
  await contrib(bwRounds['R1'].id, users['U07'].id, 50, 'paid_out', BW.R1);
  await contrib(bwRounds['R2'].id, users['U07'].id, 50, 'confirmed', BW.R2);
  await contrib(bwRounds['R3'].id, users['U07'].id, 50, 'confirmed', BW.R3);
  await contrib(bwRounds['R4'].id, users['U07'].id, 50, 'confirmed', BW.R4);
  await contrib(bwRounds['R5'].id, users['U07'].id, 50, 'confirmed', BW.R5);
  await contrib(bwRounds['R6'].id, users['U07'].id, 50, 'missed'); // covered by comm
  await contrib(bwRounds['R7'].id, users['U07'].id, 50, 'missed'); // uncommunicated
  await prisma.communicationEvent.create({
    data: {
      userId: users['U07'].id,
      groupId: biweeklyGroup.id,
      type: 'organizer_report',
      createdAt: d('2026-03-25T10:00:00Z'), // in [R6.dueDate=Mar19, R7.dueDate=Apr2) ✓
    },
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Weekly group scenarios
  // ═══════════════════════════════════════════════════════════════════════════

  // ── U10: warning reversed — miss cured ───────────────────────────────────
  // Payout Mar 15. R2 (Mar 22) was missed but cured Mar 25. R3/R4 confirmed.
  // No remaining uncommunicated misses → NO_CLASSIFICATION (full reversal).
  await member({
    groupId: weeklyGroup.id, userId: users['U10'].id, position: 1,
    payoutReceivedAt: W.R1, cyclesCompleted: 1,
    exitType: 'post_payout_warning',  // wrong — miss was cured
    exitPenaltyApplied: 30,
  });
  await contrib(wRounds['R1'].id, users['U10'].id, 25, 'paid_out', W.R1);
  // R2 was missed then cured:
  await contrib(wRounds['R2'].id, users['U10'].id, 25, 'cured',
    d('2026-03-25T10:00:00Z'), // paidAt (late)
    undefined,
    72, // cureTimeHours = 3 days late
  );
  await contrib(wRounds['R3'].id, users['U10'].id, 25, 'confirmed', W.R3);
  await contrib(wRounds['R4'].id, users['U10'].id, 25, 'confirmed', W.R4);
  await contrib(wRounds['R5'].id, users['U10'].id, 25, 'pending');

  // ── U11: drift downgraded to warning — first miss cured ──────────────────
  // Payout Mar 15. R2 (Mar 22) missed then cured. R3 (Mar 29) still missed.
  // lastGoodIdx advances to R2 (cured). Only R3 is trailing and uncommunicated
  // (19 days ago < 30) → warning (not drift).
  await member({
    groupId: weeklyGroup.id, userId: users['U11'].id, position: 2,
    payoutReceivedAt: W.R1, cyclesCompleted: 1,
    exitType: 'post_payout_drift',  // wrong — should be warning now
    exitPenaltyApplied: 80,
  });
  await contrib(wRounds['R1'].id, users['U11'].id, 25, 'paid_out', W.R1);
  await contrib(wRounds['R2'].id, users['U11'].id, 25, 'cured',
    d('2026-03-26T10:00:00Z'),
    undefined, 96,
  );
  await contrib(wRounds['R3'].id, users['U11'].id, 25, 'missed'); // still open
  await contrib(wRounds['R4'].id, users['U11'].id, 25, 'pending');
  await contrib(wRounds['R5'].id, users['U11'].id, 25, 'pending');

  console.log('\nSeed complete.\n');
  console.log(`  Monthly group id  : ${monthlyGroup.id}`);
  console.log(`  Biweekly group id : ${biweeklyGroup.id}`);
  console.log(`  Weekly group id   : ${weeklyGroup.id}`);
}

// ── Print scenario table ──────────────────────────────────────────────────────

function printScenarios(): void {
  console.log('\n┌──────────────────────────────────────────────────────────────────────────┐');
  console.log('│  Seed scenario table                                                     │');
  console.log('└──────────────────────────────────────────────────────────────────────────┘\n');

  for (const s of SCENARIOS) {
    console.log(`  ${s.tag}  Pre-set: ${s.preSetExitType ?? '(none)'}`);
    console.log(`       ${s.description}`);
    console.log(`       Expected reclassify → ${s.expectedAfterReclassify}`);
    console.log(`       Expected backfill Δ  : ${s.expectedScoreDelta}`);
    console.log();
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('\nExit Classification Seed Script');
  console.log('─'.repeat(60));
  console.log(`  DATABASE_URL: ${DB_URL.replace(/:\/\/[^@]*@/, '://***@')}`);

  if (teardown) {
    if (!execute) {
      console.log('\n  Pass --teardown --execute to confirm teardown.');
      return;
    }
    await runTeardown();
    return;
  }

  printScenarios();

  if (!execute) {
    console.log('─'.repeat(60));
    console.log('  DRY RUN — nothing written. Pass --execute to seed.\n');
    return;
  }

  console.log('  Seeding...\n');
  await seed();
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
