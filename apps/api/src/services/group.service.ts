import { prisma } from "../lib/prisma.js";
import { recordLedgerEntry } from "./ledger.service.js";
import type { Currency, GroupFrequency, Prisma } from "@prisma/client";

interface CreateGroupInput {
  name: string;
  description?: string;
  contributionAmount: number;
  currency: Currency;
  frequency: GroupFrequency;
  maxMembers: number;
  visibility?: "private" | "public";
  joinDeadline?: string;
}

function frequencyToDays(frequency: GroupFrequency): number {
  switch (frequency) {
    case "weekly":
      return 7;
    case "biweekly":
      return 14;
    case "monthly":
      return 30;
  }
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

export async function createGroup(adminId: string, data: CreateGroupInput) {
  return prisma.$transaction(async (tx) => {
    const group = await tx.susuGroup.create({
      data: {
        name: data.name,
        description: data.description,
        adminId,
        contributionAmount: data.contributionAmount,
        currency: data.currency,
        frequency: data.frequency,
        maxMembers: data.maxMembers,
        status: "forming",
        visibility: data.visibility ?? "private",
        joinDeadline: data.joinDeadline ? new Date(data.joinDeadline) : null,
      },
    });
    await writeAudit(tx, adminId, "group.create", "SusuGroup", group.id, {
      name: group.name,
      maxMembers: group.maxMembers,
    });
    return group;
  });
}

async function assertAdmin(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  groupId: string,
  userId: string,
) {
  const group = await tx.susuGroup.findUnique({ where: { id: groupId } });
  if (!group) throw new Error("Group not found");
  if (group.adminId !== userId) throw new Error("Only the group admin can perform this action");
  return group;
}

export async function inviteMember(
  groupId: string,
  adminId: string,
  phoneNumber: string,
) {
  return prisma.$transaction(async (tx) => {
    const group = await assertAdmin(tx, groupId, adminId);
    if (group.status !== "forming") {
      throw new Error("Cannot invite members after the group has started");
    }

    const currentCount = await tx.groupMember.count({ where: { groupId } });
    if (currentCount >= group.maxMembers) {
      throw new Error("Group has reached its maximum member count");
    }

    let user = await tx.user.findUnique({ where: { phoneNumber } });
    if (!user) {
      user = await tx.user.create({ data: { phoneNumber } });
    }

    const existing = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: user.id } },
    });
    if (existing) {
      throw new Error("User is already a member of this group");
    }

    const nextPosition = currentCount + 1;
    const member = await tx.groupMember.create({
      data: {
        groupId,
        userId: user.id,
        payoutPosition: nextPosition,
        status: "active",
      },
    });

    await writeAudit(tx, adminId, "group.invite_member", "GroupMember", member.id, {
      groupId,
      invitedUserId: user.id,
      phoneNumber,
    });

    console.log(
      `[SMS STUB] Invite for ${phoneNumber}: You've been invited to join the "${group.name}" susu group on Bamboo.`,
    );

    return { member, user };
  });
}

export async function assignPayoutPositions(
  groupId: string,
  adminId: string,
  orderedUserIds: string[],
) {
  return prisma.$transaction(async (tx) => {
    await assertAdmin(tx, groupId, adminId);

    const members = await tx.groupMember.findMany({
      where: { groupId, status: "active" },
    });
    if (members.length !== orderedUserIds.length) {
      throw new Error("orderedUserIds must include every active member exactly once");
    }
    const memberUserIds = new Set(members.map((m) => m.userId));
    for (const id of orderedUserIds) {
      if (!memberUserIds.has(id)) {
        throw new Error(`User ${id} is not a member of this group`);
      }
    }
    if (new Set(orderedUserIds).size !== orderedUserIds.length) {
      throw new Error("Duplicate users in orderedUserIds");
    }

    // Two-phase update to avoid unique constraint collisions on (groupId, payoutPosition).
    for (let i = 0; i < orderedUserIds.length; i++) {
      await tx.groupMember.update({
        where: { groupId_userId: { groupId, userId: orderedUserIds[i] } },
        data: { payoutPosition: -(i + 1) },
      });
    }
    for (let i = 0; i < orderedUserIds.length; i++) {
      await tx.groupMember.update({
        where: { groupId_userId: { groupId, userId: orderedUserIds[i] } },
        data: { payoutPosition: i + 1 },
      });
    }

    await writeAudit(tx, adminId, "group.assign_positions", "SusuGroup", groupId, {
      orderedUserIds,
    });

    // Transparency ledger — every reshuffle is visible to all members.
    await recordLedgerEntry(
      {
        groupId,
        memberId: adminId,
        actionType: "slot_swap",
        metadata: { orderedUserIds },
      },
      tx,
    );

    return tx.groupMember.findMany({
      where: { groupId },
      orderBy: { payoutPosition: "asc" },
    });
  });
}

export async function randomizePayoutPositions(groupId: string, adminId: string) {
  const members = await prisma.groupMember.findMany({
    where: { groupId, status: "active" },
  });
  const shuffled = members.map((m) => m.userId).sort(() => Math.random() - 0.5);
  return assignPayoutPositions(groupId, adminId, shuffled);
}

export async function activateGroup(groupId: string, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const group = await assertAdmin(tx, groupId, adminId);
    if (group.status !== "forming") {
      throw new Error("Group is not in forming state");
    }

    const members = await tx.groupMember.findMany({
      where: { groupId, status: "active" },
      orderBy: { payoutPosition: "asc" },
    });
    if (members.length < 2) {
      throw new Error("Group needs at least 2 members to activate");
    }

    const positions = members.map((m) => m.payoutPosition).sort((a, b) => a - b);
    for (let i = 0; i < positions.length; i++) {
      if (positions[i] !== i + 1) {
        throw new Error("Payout positions must be assigned 1..N with no gaps");
      }
    }

    const firstRecipient = members[0];
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + frequencyToDays(group.frequency));

    const totalExpected = group.contributionAmount.mul(members.length);

    const round = await tx.susuRound.create({
      data: {
        groupId,
        roundNumber: 1,
        recipientId: firstRecipient.userId,
        dueDate,
        totalExpected,
        status: "active",
      },
    });

    const updated = await tx.susuGroup.update({
      where: { id: groupId },
      data: { status: "active" },
    });

    await writeAudit(tx, adminId, "group.activate", "SusuGroup", groupId, {
      firstRoundId: round.id,
      memberCount: members.length,
    });

    return { group: updated, firstRound: round };
  });
}

export async function getGroupWithMembers(groupId: string, requestingUserId: string) {
  const group = await prisma.susuGroup.findUnique({
    where: { id: groupId },
    include: {
      members: {
        orderBy: { payoutPosition: "asc" },
        include: {
          user: {
            select: { id: true, phoneNumber: true, displayName: true },
          },
        },
      },
      rounds: {
        orderBy: { roundNumber: "desc" },
        take: 1,
        include: {
          recipient: {
            select: { id: true, phoneNumber: true, displayName: true },
          },
        },
      },
    },
  });
  if (!group) throw new Error("Group not found");

  const isMember =
    group.adminId === requestingUserId ||
    group.members.some((m) => m.userId === requestingUserId);
  if (!isMember) {
    throw new Error("You do not have access to this group");
  }

  return {
    ...group,
    currentRound: group.rounds[0] ?? null,
    rounds: undefined,
  };
}
