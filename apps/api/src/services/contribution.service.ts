import { prisma } from "../lib/prisma.js";
import type { Currency, PaymentMethod, Prisma } from "@prisma/client";
import { sendSMS, templates } from "./sms.service.js";

/**
 * Fire SMS side-effects after a contribution becomes confirmed. Runs outside
 * the write transaction so a notification failure never rolls back the ledger.
 * - Always: notify the contributor their payment was confirmed.
 * - When round is fully collected: notify the recipient of the payout.
 */
export async function fireConfirmedSideEffects(contributionId: string): Promise<void> {
  try {
    const c = await prisma.contribution.findUnique({
      where: { id: contributionId },
      include: {
        contributor: { select: { phoneNumber: true, displayName: true } },
        round: {
          include: {
            group: { select: { name: true, currency: true } },
            recipient: { select: { phoneNumber: true, displayName: true } },
          },
        },
      },
    });
    if (!c || c.status !== "confirmed") return;

    await sendSMS(
      c.contributor.phoneNumber,
      templates.paymentConfirmed(
        c.contributor.displayName,
        c.amount.toString(),
        c.round.group.currency,
        c.round.group.name,
        c.transactionRef ?? c.id.slice(0, 8).toUpperCase(),
      ),
    );

    const totalCollected = Number(c.round.totalCollected);
    const totalExpected = Number(c.round.totalExpected);
    const justCompleted = totalCollected >= totalExpected && totalExpected > 0;

    if (justCompleted && c.round.status !== "completed") {
      // Mark the round completed so we only fire the payout SMS once.
      await prisma.susuRound.update({
        where: { id: c.roundId },
        data: { status: "completed" },
      });
      if (!c.round.recipient) throw new Error('Round has no recipient');
      await sendSMS(
        c.round.recipient.phoneNumber,
        templates.roundPayout(
          c.round.recipient.displayName,
          totalCollected,
          c.round.group.currency,
          c.round.group.name,
          c.transactionRef ?? `R${c.round.roundNumber}`,
        ),
      );
    }
  } catch (err) {
    console.error("[sms] fireConfirmedSideEffects failed:", err);
  }
}

interface RecordContributionInput {
  roundId: string;
  contributorId: string;
  amount: number;
  currency: Currency;
  paymentMethod: PaymentMethod;
  transactionRef?: string | null;
}

async function writeAudit(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  await tx.auditLog.create({
    data: { actorId, action, entityType, entityId, metadata },
  });
}

async function assertGroupAdmin(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  groupId: string,
  userId: string,
) {
  const group = await tx.susuGroup.findUnique({ where: { id: groupId } });
  if (!group) throw new Error("Group not found");
  if (group.adminId !== userId) throw new Error("Only the group admin can perform this action");
  return group;
}

export async function recordContribution(adminId: string, data: RecordContributionInput) {
  const contribution = await prisma.$transaction(async (tx) => {
    const round = await tx.susuRound.findUnique({ where: { id: data.roundId } });
    if (!round) throw new Error("Round not found");

    const group = await assertGroupAdmin(tx, round.groupId, adminId);

    if (round.status === "completed") {
      throw new Error("Round is already completed");
    }

    const membership = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId: group.id, userId: data.contributorId } },
    });
    if (!membership || membership.status !== "active") {
      throw new Error("Contributor is not an active member of this group");
    }

    const isMobileMoney = data.paymentMethod === "orange" || data.paymentMethod === "lonestar";
    if (isMobileMoney && !data.transactionRef?.trim()) {
      throw new Error("Transaction reference is required for mobile-money payments");
    }

    const status = isMobileMoney ? "confirmed" : "pending";
    const paidAt = status === "confirmed" ? new Date() : null;

    let latenessRatio: number | null = null;
    if (paidAt !== null && round.dueDate !== null) {
      const frequencyDays = ({ weekly: 7, biweekly: 14, monthly: 30 } as Record<string, number>)[group.frequency] ?? 30;
      const msPerDay = 1000 * 60 * 60 * 24;
      latenessRatio = paidAt <= round.dueDate
        ? 0.0
        : Math.min(1.0, (paidAt.getTime() - round.dueDate.getTime()) / (frequencyDays * msPerDay));
    }

    const contribution = await tx.contribution.create({
      data: {
        roundId: data.roundId,
        contributorId: data.contributorId,
        amount: data.amount,
        currency: data.currency,
        paymentMethod: data.paymentMethod,
        transactionRef: data.transactionRef?.trim() || null,
        status,
        paidAt,
        latenessRatio,
      },
    });

    await writeAudit(tx, adminId, "contribution.record", "Contribution", contribution.id, {
      roundId: data.roundId,
      contributorId: data.contributorId,
      amount: data.amount,
      paymentMethod: data.paymentMethod,
      status,
    });

    if (status === "confirmed") {
      const updated = await tx.susuRound.update({
        where: { id: round.id },
        data: { totalCollected: { increment: contribution.amount } },
      });
      await writeAudit(tx, adminId, "contribution.auto_confirm", "Contribution", contribution.id, {
        roundId: round.id,
        newTotalCollected: updated.totalCollected.toString(),
      });
    }

    return contribution;
  });

  if (contribution.status === "confirmed") {
    void fireConfirmedSideEffects(contribution.id);
  }
  return contribution;
}

export async function confirmContribution(adminId: string, contributionId: string) {
  const updated = await prisma.$transaction(async (tx) => {
    const contribution = await tx.contribution.findUnique({
      where: { id: contributionId },
      include: { round: true },
    });
    if (!contribution) throw new Error("Contribution not found");

    const group = await assertGroupAdmin(tx, contribution.round.groupId, adminId);

    if (contribution.status === "confirmed") {
      throw new Error("Contribution is already confirmed");
    }
    if (contribution.status === "paid_out") {
      throw new Error("Paid-out contributions cannot be re-confirmed");
    }

    const paidAt = new Date();

    let latenessRatio: number | null = null;
    let cureTimeHours: number | null = null;
    if (contribution.round.dueDate !== null) {
      const frequencyDays = ({ weekly: 7, biweekly: 14, monthly: 30 } as Record<string, number>)[group.frequency] ?? 30;
      const msPerDay = 1000 * 60 * 60 * 24;
      latenessRatio = paidAt <= contribution.round.dueDate
        ? 0.0
        : Math.min(1.0, (paidAt.getTime() - contribution.round.dueDate.getTime()) / (frequencyDays * msPerDay));
      cureTimeHours = paidAt > contribution.round.dueDate
        ? Math.ceil((paidAt.getTime() - contribution.round.dueDate.getTime()) / (1000 * 60 * 60))
        : null;
    }

    const updated = await tx.contribution.update({
      where: { id: contributionId },
      data: { status: "confirmed", paidAt, latenessRatio, cureTimeHours },
    });

    const round = await tx.susuRound.update({
      where: { id: contribution.roundId },
      data: { totalCollected: { increment: contribution.amount } },
    });

    await writeAudit(tx, adminId, "contribution.confirm", "Contribution", contribution.id, {
      roundId: contribution.roundId,
      previousStatus: "pending",
      newStatus: "confirmed",
      newTotalCollected: round.totalCollected.toString(),
    });

    return updated;
  });

  void fireConfirmedSideEffects(updated.id);
  return updated;
}

export async function getRoundContributions(
  groupId: string,
  roundId: string,
  requestingUserId: string,
) {
  const round = await prisma.susuRound.findUnique({
    where: { id: roundId },
    include: { group: true },
  });
  if (!round || round.groupId !== groupId) throw new Error("Round not found");

  const isAdmin = round.group.adminId === requestingUserId;
  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: requestingUserId } },
  });
  if (!isAdmin && !membership) {
    throw new Error("You do not have access to this round");
  }

  return prisma.contribution.findMany({
    where: { roundId },
    orderBy: [{ status: "asc" }, { paidAt: "desc" }],
    include: {
      contributor: {
        select: { id: true, phoneNumber: true, displayName: true },
      },
    },
  });
}

export async function getRoundStatus(
  groupId: string,
  roundId: string,
  requestingUserId: string,
) {
  const round = await prisma.susuRound.findUnique({
    where: { id: roundId },
    include: {
      group: {
        include: {
          members: {
            where: { status: "active" },
            include: {
              user: { select: { id: true, phoneNumber: true, displayName: true } },
            },
          },
        },
      },
      recipient: { select: { id: true, phoneNumber: true, displayName: true } },
    },
  });
  if (!round || round.groupId !== groupId) throw new Error("Round not found");

  const isAdmin = round.group.adminId === requestingUserId;
  const isMember = round.group.members.some((m) => m.userId === requestingUserId);
  if (!isAdmin && !isMember) {
    throw new Error("You do not have access to this round");
  }

  const contributions = await prisma.contribution.findMany({
    where: { roundId },
    include: {
      contributor: {
        select: { id: true, phoneNumber: true, displayName: true },
      },
    },
  });

  const confirmed = contributions.filter((c) => c.status === "confirmed");
  const pending = contributions.filter((c) => c.status === "pending");
  const contributorIds = new Set(contributions.map((c) => c.contributorId));
  const missing = round.group.members
    .filter((m) => !contributorIds.has(m.userId))
    .map((m) => ({
      member: m,
      expectedAmount: round.group.contributionAmount.toString(),
    }));

  return {
    round: {
      id: round.id,
      roundNumber: round.roundNumber,
      dueDate: round.dueDate,
      totalExpected: round.totalExpected.toString(),
      totalCollected: round.totalCollected.toString(),
      status: round.status,
      recipient: round.recipient,
    },
    group: {
      id: round.group.id,
      name: round.group.name,
      adminId: round.group.adminId,
      contributionAmount: round.group.contributionAmount.toString(),
      currency: round.group.currency,
    },
    confirmed,
    pending,
    missing,
  };
}
