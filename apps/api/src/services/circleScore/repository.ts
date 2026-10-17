// ============================================================================
// Circle Score — repository layer
//
// Fetches all data required by the scoring service from the DB using ≤5
// Prisma queries. Maps Prisma types → ScoreInput so the calculators have
// zero Prisma dependency.
// ============================================================================

import { prisma } from '../../lib/prisma.js';
import type {
  ScoreInput,
  PaymentInput,
  MembershipInput,
  RoundInput,
  VouchInput,
  InviteInput,
  OrganizerStatsInput,
  GroupFrequency,
  MemberExitType,
  ContributionStatus,
} from './types.js';
import { kycLevelFromStatus } from './calculators/verification.js';

/** Cadence → integer days used for cadenceDays on PaymentInput. */
function cadenceDays(frequency: string): number {
  switch (frequency) {
    case 'weekly':
      return 7;
    case 'biweekly':
      return 14;
    default:
      return 30; // monthly
  }
}

/**
 * Fetch all inputs needed to compute a Circle Score for a single user.
 * Runs 5 DB queries (user, contributions, memberships, vouches, invites+organizer).
 */
export async function fetchScoringInputs(userId: string, now: Date): Promise<ScoreInput> {
  // ---- Q1: User ----------------------------------------------------------------
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      createdAt: true,
      kycStatus: true,
      suspendedAt: true,
    },
  });

  const kycLevel = kycLevelFromStatus(
    user.kycStatus as 'unverified' | 'pending' | 'verified' | 'rejected',
    user.suspendedAt,
  );

  // ---- Q2: Contributions (with round + group context) -----------------------
  const contributions = await prisma.contribution.findMany({
    where: { contributorId: userId },
    select: {
      id: true,
      status: true,
      paidAt: true,
      latenessRatio: true,
      cureTimeHours: true,
      amount: true,
      round: {
        select: {
          dueDate: true,
          group: {
            select: {
              frequency: true,
              pausedAt: true,
            },
          },
        },
      },
    },
  });

  const payments: PaymentInput[] = contributions.map((c) => ({
    id: c.id,
    dueDate: c.round.dueDate!,
    paidAt: c.paidAt,
    status: c.status as ContributionStatus,
    latenessRatio: c.latenessRatio,
    cureTimeHours: c.cureTimeHours,
    cadenceDays: cadenceDays(c.round.group.frequency),
    amount: Number(c.amount),
    groupPausedAt: c.round.group.pausedAt,
  }));

  // ---- Q3: Group memberships (with group metadata) --------------------------
  const memberRows = await prisma.groupMember.findMany({
    where: { userId },
    select: {
      id: true,
      groupId: true,
      payoutPosition: true,
      status: true,
      joinedAt: true,
      leftAt: true,
      exitType: true,
      exitClassifiedAt: true,
      payoutReceivedAt: true,
      cyclesCompleted: true,
      firstCompletedCycleAt: true,
      group: {
        select: {
          frequency: true,
          contributionAmount: true,
          recurring: true,
          maxMembers: true,
          adminId: true,
        },
      },
    },
  });

  const memberships: MembershipInput[] = memberRows.map((m) => ({
    id: m.id,
    groupId: m.groupId,
    // Removed members have payoutPosition = null; fall back to 0 so the
    // calculators (which only care about position for active memberships) get
    // a safe sentinel rather than failing the type-check.
    payoutPosition: m.payoutPosition ?? 0,
    totalPositions: m.group.maxMembers,
    status: m.status as 'active' | 'removed',
    joinedAt: m.joinedAt,
    leftAt: m.leftAt,
    exitType: m.exitType as MemberExitType | null,
    exitClassifiedAt: m.exitClassifiedAt,
    payoutReceivedAt: m.payoutReceivedAt,
    cyclesCompleted: m.cyclesCompleted,
    firstCompletedCycleAt: m.firstCompletedCycleAt,
    groupFrequency: m.group.frequency as GroupFrequency,
    contributionAmount: Number(m.group.contributionAmount),
    isRecurring: m.group.recurring,
  }));

  // Derive rounds for continuous groups the user is/was in.
  // We fetch completed SusuRound rows for groups where the user has a membership.
  const groupIds = [...new Set(memberRows.map((m) => m.groupId))];

  const roundRows = groupIds.length > 0
    ? await prisma.susuRound.findMany({
        where: {
          groupId: { in: groupIds },
          status: 'completed',
        },
        select: {
          id: true,
          groupId: true,
          recipientId: true,
          dueDate: true,
          completedAt: true,
          status: true,
          roundNumber: true,
          group: { select: { maxMembers: true } },
        },
      })
    : [];

  const rounds: RoundInput[] = roundRows
    .filter((r) => r.dueDate !== null && r.recipientId !== null)
    .map((r) => ({
    id: r.id,
    groupId: r.groupId,
    recipientId: r.recipientId!,
    dueDate: r.dueDate!,
    completedAt: r.completedAt,
    status: r.status as 'pending' | 'active' | 'completed' | 'forfeited',
    roundNumber: r.roundNumber,
    totalGroupSize: r.group.maxMembers,
  }));

  // ---- Q4: Vouches (given and received in one query, partitioned in memory) -
  const allVouches = await prisma.vouch.findMany({
    where: {
      OR: [{ voucherId: userId }, { voucheeId: userId }],
    },
    select: {
      id: true,
      voucherId: true,
      voucheeId: true,
      stakeAmount: true,
      status: true,
      createdAt: true,
      resolvedAt: true,
      lastRenewedAt: true,
      voucher: { select: { currentScore: true } },
    },
  });

  const receivedVouches: VouchInput[] = allVouches
    .filter((v) => v.voucheeId === userId)
    .map((v) => ({
      id: v.id,
      voucherId: v.voucherId,
      voucheeId: v.voucheeId,
      stakeAmount: v.stakeAmount,
      status: v.status as VouchInput['status'],
      createdAt: v.createdAt,
      resolvedAt: v.resolvedAt,
      lastRenewedAt: v.lastRenewedAt,
      voucherCurrentScore: v.voucher.currentScore,
    }));

  const givenVouches: VouchInput[] = allVouches
    .filter((v) => v.voucherId === userId)
    .map((v) => ({
      id: v.id,
      voucherId: v.voucherId,
      voucheeId: v.voucheeId,
      stakeAmount: v.stakeAmount,
      status: v.status as VouchInput['status'],
      createdAt: v.createdAt,
      resolvedAt: v.resolvedAt,
      lastRenewedAt: v.lastRenewedAt,
      voucherCurrentScore: v.voucher.currentScore,
    }));

  // ---- Q5: Invites sent + organized groups (parallel in JS) ----------------
  const [inviteRows, organizedGroups] = await Promise.all([
    prisma.invite.findMany({
      where: { inviterId: userId },
      select: {
        id: true,
        sentAt: true,
        acceptedAt: true,
        firstCycleCompletedAt: true,
      },
    }),
    prisma.susuGroup.findMany({
      where: { adminId: userId },
      select: {
        status: true,
        maxMembers: true,
        members: {
          select: {
            status: true,
            exitType: true,
            payoutReceivedAt: true,
          },
        },
      },
    }),
  ]);

  const invites: InviteInput[] = inviteRows.map((i) => ({
    id: i.id,
    sentAt: i.sentAt,
    acceptedAt: i.acceptedAt,
    firstCycleCompletedAt: i.firstCycleCompletedAt,
  }));

  const organizerStats: OrganizerStatsInput | null =
    organizedGroups.length === 0
      ? null
      : {
          groups: organizedGroups.map((g) => {
            const totalMembers = g.members.length;
            // "Stayed" = active or left cleanly after payout
            const membersWhoStayed = g.members.filter(
              (m) =>
                m.status === 'active' ||
                m.exitType === 'clean_post_payout',
            ).length;
            return {
              status: g.status as 'forming' | 'active' | 'completed',
              totalMembers,
              membersWhoStayed,
            };
          }),
        };

  return {
    user: {
      id: user.id,
      createdAt: user.createdAt,
      kycLevel,
      suspendedAt: user.suspendedAt,
    },
    payments,
    memberships,
    rounds,
    vouches: { received: receivedVouches, given: givenVouches },
    invites,
    organizerStats,
    now,
  };
}

// ---- Reduced view helper ----------------------------------------------------

/**
 * Fetch the minimal data needed for the reduced (third-party) score view.
 * Much cheaper than a full scoring-input fetch.
 */
export async function fetchReducedViewData(userId: string): Promise<{
  createdAt: Date;
  cyclesCompleted: number;
  confirmedPayments: number;
  totalScoredPayments: number;
  activeVouchesReceived: number;
}> {
  const [user, memberAgg, contribStats, vouchCount] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { createdAt: true },
    }),
    prisma.groupMember.aggregate({
      where: { userId },
      _sum: { cyclesCompleted: true },
    }),
    prisma.contribution.groupBy({
      by: ['status'],
      where: { contributorId: userId },
      _count: true,
    }),
    prisma.vouch.count({
      where: { voucheeId: userId, status: 'active' },
    }),
  ]);

  const SCORED = new Set(['confirmed', 'cured', 'paid_out', 'missed']);
  const totalScored = contribStats
    .filter((r) => SCORED.has(r.status))
    .reduce((s, r) => s + r._count, 0);
  const confirmed = contribStats
    .filter((r) => r.status === 'confirmed' || r.status === 'paid_out')
    .reduce((s, r) => s + r._count, 0);

  return {
    createdAt: user.createdAt,
    cyclesCompleted: memberAgg._sum.cyclesCompleted ?? 0,
    confirmedPayments: confirmed,
    totalScoredPayments: totalScored,
    activeVouchesReceived: vouchCount,
  };
}
