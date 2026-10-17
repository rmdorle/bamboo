import { prisma } from "../lib/prisma.js";
import { recordLedgerEntry } from "./ledger.service.js";
import type { Currency, GroupFrequency, Prisma } from "@prisma/client";
import { enqueueScoreRecompute } from "../jobs/scoreRecompute.enqueue.js";
import { generatePayoutSchedule } from "./schedule.service.js";

interface CreateGroupInput {
  name: string;
  description?: string;
  contributionAmount: number;
  currency: Currency;
  frequency: GroupFrequency;
  maxMembers: number;
  slotsPerMember?: number;
  visibility?: "private" | "public";
  joinDeadline?: string;
  recurring?: boolean;
  durationMonths?: number;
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
        recurring: data.recurring ?? false,
        slotsPerMember: data.slotsPerMember ?? 1,
        durationMonths: data.recurring ? data.durationMonths ?? null : null,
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

/**
 * Asserts the member can be modified (removed or replaced) without breaking
 * the payout schedule. Throws if the member has already received a payout
 * or is the recipient of the current in-progress round.
 */
async function assertMemberModifiable(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  groupId: string,
  userId: string,
) {
  const completedRecipient = await tx.susuRound.findFirst({
    where: { groupId, recipientId: userId, status: "completed" },
  });
  if (completedRecipient) {
    throw new Error("Cannot modify a member who has already received a payout");
  }
  const activeRecipient = await tx.susuRound.findFirst({
    where: { groupId, recipientId: userId, status: "active" },
  });
  if (activeRecipient) {
    throw new Error("Cannot modify recipient — round already in progress");
  }
}

export async function removeMember(
  groupId: string,
  adminId: string,
  memberUserId: string,
) {
  return prisma.$transaction(async (tx) => {
    const group = await assertAdmin(tx, groupId, adminId);
    if (group.visibility === "public") {
      throw new Error("Public circles cannot drop members — use replace instead");
    }
    // Once the circle is running, the pot and the payout schedule assume every
    // seat is filled: dropping a member would make each payout larger than
    // what was collected, and that member's payout round could never run.
    if (group.status !== "forming") {
      throw new Error("Members can only be removed while the circle is forming — use replace instead");
    }
    if (memberUserId === adminId) {
      throw new Error("The admin cannot remove themselves");
    }

    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: memberUserId } },
    });
    if (!member) throw new Error("Member not found in this group");

    await assertMemberModifiable(tx, groupId, memberUserId);

    const removedPosition = member.payoutPosition;

    // Soft-delete: preserve the row for Circle Score history (cyclesCompleted,
    // exitType, leftAt are all used by the tenure/commitment buckets).
    // Position is cleared to NULL so multiple soft-deletes never conflict with
    // the partial unique index on (groupId, payoutPosition) WHERE status='active'.
    await tx.groupMember.update({
      where: { id: member.id },
      data: {
        status: "removed",
        leftAt: new Date(),
        // Admin-forced removal before payout = silent_pre_payout penalty.
        // The exit-classification service can refine this later.
        exitType: "silent_pre_payout",
        payoutPosition: null,
      },
    });

    // Compact remaining active members so 1..N stays contiguous (required by activateGroup).
    if (removedPosition !== null) {
      const above = await tx.groupMember.findMany({
        where: {
          groupId,
          status: "active",
          payoutPosition: { gt: removedPosition },
        },
        orderBy: { payoutPosition: "asc" },
      });
      // Two-phase to avoid unique(groupId, payoutPosition) collisions while
      // shifting. Positions temporarily go negative, then land at target.
      for (const m of above) {
        await tx.groupMember.update({
          where: { id: m.id },
          data: { payoutPosition: -(m.payoutPosition!) },
        });
      }
      for (const m of above) {
        await tx.groupMember.update({
          where: { id: m.id },
          data: { payoutPosition: m.payoutPosition! - 1 },
        });
      }
    }

    await writeAudit(tx, adminId, "group.remove_member", "GroupMember", member.id, {
      groupId,
      removedUserId: memberUserId,
      removedPosition,
    });
    await recordLedgerEntry(
      {
        groupId,
        memberId: adminId,
        actionType: "slot_swap",
        metadata: { operation: "remove", removedUserId: memberUserId, position: removedPosition },
      },
      tx,
    );

    return { removed: true, position: removedPosition };
  }).then((result) => {
    // Enqueue score recompute for the removed member after the transaction
    // commits (exit-type change affects commitment bucket).
    enqueueScoreRecompute(memberUserId, {
      priority: 5,
      reason: 'member_removed',
    }).catch(() => {});
    return result;
  });
}

export async function replaceMember(
  groupId: string,
  adminId: string,
  memberUserId: string,
  newPhoneNumber: string,
) {
  return prisma.$transaction(async (tx) => {
    const group = await assertAdmin(tx, groupId, adminId);
    if (memberUserId === adminId) {
      throw new Error("The admin cannot replace themselves");
    }

    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: memberUserId } },
    });
    if (!member) throw new Error("Member not found in this group");

    await assertMemberModifiable(tx, groupId, memberUserId);

    let newUser = await tx.user.findUnique({ where: { phoneNumber: newPhoneNumber } });
    if (!newUser) {
      newUser = await tx.user.create({ data: { phoneNumber: newPhoneNumber } });
    }
    if (newUser.id === memberUserId) {
      throw new Error("Replacement phone is already this member");
    }

    const alreadyInGroup = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: newUser.id } },
    });
    if (alreadyInGroup) {
      throw new Error("Replacement user is already a member of this group");
    }

    const position = member.payoutPosition;
    await tx.groupMember.delete({ where: { id: member.id } });
    const created = await tx.groupMember.create({
      data: {
        groupId,
        userId: newUser.id,
        payoutPosition: position,
        status: "active",
      },
    });

    // Rounds and the schedule are written at activation with the recipient's
    // user id. Hand the departing member's future payouts to the replacement,
    // or those rounds would name someone who is no longer a member and never
    // pay out. assertMemberModifiable already ruled out completed/active rounds.
    if (group.status !== "forming") {
      await tx.susuRound.updateMany({
        where: { groupId, recipientId: memberUserId, status: "pending" },
        data: { recipientId: newUser.id },
      });
      await tx.payoutSchedule.updateMany({
        where: { groupId, userId: memberUserId },
        data: { userId: newUser.id },
      });
    }

    await writeAudit(tx, adminId, "group.replace_member", "GroupMember", created.id, {
      groupId,
      replacedUserId: memberUserId,
      replacementUserId: newUser.id,
      position,
    });
    await recordLedgerEntry(
      {
        groupId,
        memberId: adminId,
        actionType: "slot_swap",
        metadata: {
          operation: "replace",
          replacedUserId: memberUserId,
          replacementUserId: newUser.id,
          position,
        },
      },
      tx,
    );

    return { member: created, user: newUser };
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

    // All active forming members must have a position; null would indicate a
    // data integrity bug. Filter to be safe, then sort numerically.
    const positions = members
      .map((m) => m.payoutPosition)
      .filter((p): p is number => p !== null)
      .sort((a, b) => a - b);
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

    // Always generate the full schedule + every round up front; otherwise a
    // single-slot circle has no round 2 and the group completes after round 1.
    const scheduleResult = await generatePayoutSchedule(groupId, tx);

    const updated = await tx.susuGroup.update({
      where: { id: groupId },
      data: { status: "active" },
    });

    await writeAudit(tx, adminId, "group.activate", "SusuGroup", groupId, {
      firstRoundId: round.id,
      memberCount: members.length,
      slotsPerMember: group.slotsPerMember,
      totalRounds: scheduleResult.totalRounds,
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
