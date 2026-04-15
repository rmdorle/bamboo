import { prisma } from "../lib/prisma.js";

export interface MarketplaceGroup {
  id: string;
  name: string;
  description: string | null;
  contributionAmount: string;
  currency: "USD" | "LRD";
  frequency: "weekly" | "biweekly" | "monthly";
  maxMembers: number;
  memberCount: number;
  seatsLeft: number;
  joinDeadline: string | null;
  deadlineHoursLeft: number | null;
  admin: { id: string; displayName: string | null };
  createdAt: string;
}

function hoursUntil(iso: Date | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((iso.getTime() - Date.now()) / (1000 * 60 * 60)));
}

/**
 * Lists groups any authenticated user can join:
 * visibility = public, status = forming, seats remaining, deadline not passed.
 * Excludes groups the caller already belongs to or admins.
 */
export async function listOpenGroups(viewerUserId: string): Promise<MarketplaceGroup[]> {
  const now = new Date();

  const groups = await prisma.susuGroup.findMany({
    where: {
      visibility: "public",
      status: "forming",
      adminId: { not: viewerUserId },
      OR: [{ joinDeadline: null }, { joinDeadline: { gt: now } }],
      members: { none: { userId: viewerUserId } },
    },
    include: {
      admin: { select: { id: true, displayName: true } },
      _count: { select: { members: true } },
    },
    orderBy: [{ joinDeadline: "asc" }, { createdAt: "desc" }],
  });

  return groups
    .filter((g) => g._count.members < g.maxMembers)
    .map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      contributionAmount: g.contributionAmount.toString(),
      currency: g.currency,
      frequency: g.frequency,
      maxMembers: g.maxMembers,
      memberCount: g._count.members,
      seatsLeft: g.maxMembers - g._count.members,
      joinDeadline: g.joinDeadline?.toISOString() ?? null,
      deadlineHoursLeft: hoursUntil(g.joinDeadline),
      admin: { id: g.admin.id, displayName: g.admin.displayName },
      createdAt: g.createdAt.toISOString(),
    }));
}

/**
 * Join a public forming group.
 * Re-checks every eligibility rule inside a transaction so we never race past
 * the deadline or oversell seats.
 */
export async function joinOpenGroup(userId: string, groupId: string) {
  return prisma.$transaction(async (tx) => {
    const group = await tx.susuGroup.findUnique({
      where: { id: groupId },
      include: { _count: { select: { members: true } } },
    });
    if (!group) throw new Error("Group not found");

    if (group.visibility !== "public") {
      throw new Error("This group is not open to the marketplace");
    }
    if (group.status !== "forming") {
      throw new Error("This group is no longer accepting members");
    }
    if (group.adminId === userId) {
      throw new Error("Admin is already a member of this group");
    }
    if (group.joinDeadline && group.joinDeadline.getTime() <= Date.now()) {
      throw new Error("The join deadline has passed");
    }
    if (group._count.members >= group.maxMembers) {
      throw new Error("This group is full");
    }

    const existing = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (existing) throw new Error("You have already joined this group");

    const nextPosition = group._count.members + 1;

    const member = await tx.groupMember.create({
      data: {
        groupId,
        userId,
        payoutPosition: nextPosition,
        status: "active",
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: userId,
        action: "group.join_marketplace",
        entityType: "SusuGroup",
        entityId: groupId,
        metadata: { payoutPosition: nextPosition },
      },
    });

    return { group, member };
  });
}
