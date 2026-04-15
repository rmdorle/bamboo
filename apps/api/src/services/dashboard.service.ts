import { prisma } from "../lib/prisma.js";
import {
  getBulkReliability,
  getMemberReliability,
  logReliabilityView,
  type MemberReliability,
} from "./reliability.service.js";

const STALE_RATE_MS = 25 * 60 * 60 * 1000;

export async function getMemberDashboard(userId: string) {
  const memberships = await prisma.groupMember.findMany({
    where: { userId, status: "active" },
    include: {
      group: {
        include: {
          rounds: {
            orderBy: { roundNumber: "desc" },
            take: 1,
            include: {
              recipient: { select: { id: true, phoneNumber: true, displayName: true } },
            },
          },
        },
      },
    },
  });

  const allGroups = memberships.map((m) => ({
    id: m.group.id,
    name: m.group.name,
    adminId: m.group.adminId,
    contributionAmount: m.group.contributionAmount.toString(),
    currency: m.group.currency,
    frequency: m.group.frequency,
    maxMembers: m.group.maxMembers,
    status: m.group.status,
    payoutPosition: m.payoutPosition,
    currentRound: m.group.rounds[0]
      ? {
          id: m.group.rounds[0].id,
          roundNumber: m.group.rounds[0].roundNumber,
          dueDate: m.group.rounds[0].dueDate,
          totalExpected: m.group.rounds[0].totalExpected.toString(),
          totalCollected: m.group.rounds[0].totalCollected.toString(),
          status: m.group.rounds[0].status,
          recipient: m.group.rounds[0].recipient,
        }
      : null,
  }));

  const upcomingDueDates = allGroups
    .filter((g) => g.status === "active" && g.currentRound && g.currentRound.status !== "completed")
    .map((g) => g.currentRound!.dueDate)
    .filter((d) => d.getTime() >= Date.now())
    .sort((a, b) => a.getTime() - b.getTime());
  const nextDueDate = upcomingDueDates[0] ?? null;

  const contributionHistory = await prisma.contribution.findMany({
    where: { contributorId: userId },
    orderBy: [{ paidAt: "desc" }, { id: "desc" }],
    include: {
      round: {
        select: {
          id: true,
          roundNumber: true,
          group: { select: { id: true, name: true, currency: true } },
        },
      },
    },
  });

  // For each active group, include the ledger for its current round.
  const activeGroupsWithRound = allGroups.filter(
    (g) => g.status === "active" && g.currentRound,
  );

  const currentRoundLedger = await Promise.all(
    activeGroupsWithRound.map(async (g) => {
      const [members, contributions] = await Promise.all([
        prisma.groupMember.findMany({
          where: { groupId: g.id, status: "active" },
          orderBy: { payoutPosition: "asc" },
          include: {
            user: { select: { id: true, phoneNumber: true, displayName: true } },
          },
        }),
        prisma.contribution.findMany({
          where: { roundId: g.currentRound!.id },
        }),
      ]);
      const byUser = new Map(contributions.map((c) => [c.contributorId, c]));
      const entries = members.map((m) => {
        const c = byUser.get(m.userId);
        return {
          userId: m.userId,
          displayName: m.user.displayName,
          phoneNumber: m.user.phoneNumber,
          payoutPosition: m.payoutPosition,
          contributionStatus: c ? c.status : ("missing" as const),
          amount: c?.amount.toString() ?? null,
          paidAt: c?.paidAt ?? null,
          transactionRef: c?.transactionRef ?? null,
        };
      });
      return {
        groupId: g.id,
        groupName: g.name,
        roundId: g.currentRound!.id,
        roundNumber: g.currentRound!.roundNumber,
        entries,
      };
    }),
  );

  const reliability = await getMemberReliability(userId);

  return {
    reliability,
    allGroups,
    nextDueDate,
    contributionHistory: contributionHistory.map((c) => ({
      id: c.id,
      amount: c.amount.toString(),
      currency: c.currency,
      paymentMethod: c.paymentMethod,
      transactionRef: c.transactionRef,
      status: c.status,
      paidAt: c.paidAt,
      round: {
        id: c.round.id,
        roundNumber: c.round.roundNumber,
        group: c.round.group,
      },
    })),
    currentRoundLedger,
  };
}

export async function getAdminDashboard(adminId: string, groupId: string) {
  const group = await prisma.susuGroup.findUnique({
    where: { id: groupId },
    include: {
      rounds: {
        orderBy: { roundNumber: "desc" },
        take: 1,
        include: {
          recipient: { select: { id: true, phoneNumber: true, displayName: true } },
        },
      },
      members: {
        orderBy: { payoutPosition: "asc" },
        where: { status: "active" },
        include: {
          user: { select: { id: true, phoneNumber: true, displayName: true } },
        },
      },
    },
  });
  if (!group) throw new Error("Group not found");
  if (group.adminId !== adminId) throw new Error("Only the group admin can view this dashboard");

  const currentRound = group.rounds[0] ?? null;

  const contributions = currentRound
    ? await prisma.contribution.findMany({ where: { roundId: currentRound.id } })
    : [];

  const byUser = new Map(contributions.map((c) => [c.contributorId, c]));
  const memberUserIds = group.members.map((m) => m.userId);
  const reliabilityByUser = await getBulkReliability(memberUserIds);
  // Audit that the admin looked at each other member's reliability score.
  await Promise.all(
    memberUserIds
      .filter((id) => id !== adminId)
      .map((id) => logReliabilityView(adminId, id)),
  );

  const memberRoster = group.members.map((m) => {
    const c = byUser.get(m.userId);
    return {
      userId: m.userId,
      displayName: m.user.displayName,
      phoneNumber: m.user.phoneNumber,
      payoutPosition: m.payoutPosition,
      contributionStatus: c ? c.status : ("missing" as const),
      contributionId: c?.id ?? null,
      amount: c?.amount.toString() ?? null,
      paidAt: c?.paidAt ?? null,
      paymentMethod: c?.paymentMethod ?? null,
      transactionRef: c?.transactionRef ?? null,
      reliability: reliabilityByUser[m.userId] as MemberReliability,
    };
  });

  const latestRate = await prisma.exchangeRate.findFirst({
    orderBy: { recordedAt: "desc" },
  });
  const exchangeRate = latestRate
    ? {
        id: latestRate.id,
        usdToLrd: latestRate.usdToLrd.toString(),
        recordedAt: latestRate.recordedAt,
        isStale: Date.now() - latestRate.recordedAt.getTime() > STALE_RATE_MS,
      }
    : null;

  const totalExpected = currentRound ? Number(currentRound.totalExpected) : 0;
  const totalCollected = currentRound ? Number(currentRound.totalCollected) : 0;
  const percentComplete =
    totalExpected > 0 ? Math.round((totalCollected / totalExpected) * 100) : 0;

  return {
    group: {
      id: group.id,
      name: group.name,
      adminId: group.adminId,
      contributionAmount: group.contributionAmount.toString(),
      currency: group.currency,
      frequency: group.frequency,
      maxMembers: group.maxMembers,
      status: group.status,
    },
    currentRound: currentRound
      ? {
          id: currentRound.id,
          roundNumber: currentRound.roundNumber,
          dueDate: currentRound.dueDate,
          totalExpected: currentRound.totalExpected.toString(),
          totalCollected: currentRound.totalCollected.toString(),
          status: currentRound.status,
          recipient: currentRound.recipient,
        }
      : null,
    memberRoster,
    exchangeRate,
    summary: {
      totalCollected: totalCollected.toString(),
      totalExpected: totalExpected.toString(),
      percentComplete,
    },
  };
}
