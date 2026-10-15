import { Prisma, LedgerActionType } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export interface LedgerWrite {
  groupId: string;
  actionType: LedgerActionType;
  memberId?: string | null;
  amount?: number | string | null;
  currency?: "USD" | "LRD" | null;
  roundNumber?: number | null;
  mobileRef?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Write one immutable ledger row. Callers should funnel every financial
 * event through this function so the transparency feed is canonical.
 * Accepts an optional tx so writes can participate in a parent transaction
 * (e.g. inside the webhook pipeline's confirm-contribution txn).
 */
export async function recordLedgerEntry(
  input: LedgerWrite,
  tx: Prisma.TransactionClient | typeof prisma = prisma,
) {
  return tx.ledgerEntry.create({
    data: {
      groupId: input.groupId,
      actionType: input.actionType,
      memberId: input.memberId ?? null,
      amount:
        input.amount === null || input.amount === undefined
          ? null
          : typeof input.amount === "string"
            ? new Prisma.Decimal(input.amount)
            : new Prisma.Decimal(input.amount),
      currency: input.currency ?? null,
      roundNumber: input.roundNumber ?? null,
      mobileRef: input.mobileRef ?? null,
      metadata: input.metadata ?? {},
    },
  });
}

/**
 * Membership gate — the single source of truth for "can this user see this
 * group's private data". Used by the ledger, status endpoint, and anywhere
 * else that needs group-scoped visibility.
 */
export async function assertGroupMember(groupId: string, userId: string): Promise<void> {
  const group = await prisma.susuGroup.findUnique({
    where: { id: groupId },
    select: { id: true, adminId: true },
  });
  if (!group) throw new LedgerAccessError("Group not found", "not_found");

  if (group.adminId === userId) return;

  const member = await prisma.groupMember.findFirst({
    where: { groupId, userId, status: "active" },
    select: { id: true },
  });
  if (!member) {
    throw new LedgerAccessError(
      "You are not a member of this group",
      "forbidden",
    );
  }
}

export class LedgerAccessError extends Error {
  constructor(
    message: string,
    public code: "not_found" | "forbidden",
  ) {
    super(message);
    this.name = "LedgerAccessError";
  }
}

/**
 * Returns the full ledger for a group, newest first, after the membership
 * gate passes. Pagination is keyset on (timestamp, id) for stable ordering.
 */
export async function getGroupLedger(
  groupId: string,
  userId: string,
  opts: { limit?: number; before?: Date } = {},
) {
  await assertGroupMember(groupId, userId);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = await prisma.ledgerEntry.findMany({
    where: {
      groupId,
      ...(opts.before ? { timestamp: { lt: opts.before } } : {}),
    },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: limit,
    include: {
      member: { select: { id: true, displayName: true, phoneNumber: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    groupId: r.groupId,
    memberId: r.memberId,
    memberName: r.member?.displayName ?? null,
    actionType: r.actionType,
    amount: r.amount?.toString() ?? null,
    currency: r.currency,
    roundNumber: r.roundNumber,
    mobileRef: r.mobileRef,
    timestamp: r.timestamp.toISOString(),
  }));
}

/**
 * Current-round status view.
 *
 * Privacy rule: amounts are only disclosed to the round recipient and to
 * the group admin. Non-recipients see *who* has paid and *who* has not —
 * the same social-pressure signal the physical susu gives — but not the
 * per-person dollar amounts. The group-wide contribution amount is public
 * (it's a rule of the circle) so we return it as `contributionAmount`,
 * but per-user payment amounts and aggregate totals are masked unless
 * the caller is the recipient or the admin.
 */
export async function getGroupStatus(groupId: string, userId: string) {
  await assertGroupMember(groupId, userId);

  const group = await prisma.susuGroup.findUnique({
    where: { id: groupId },
    include: {
      members: {
        where: { status: "active" },
        include: {
          user: { select: { id: true, phoneNumber: true, displayName: true } },
        },
        orderBy: { payoutPosition: "asc" },
      },
      rounds: {
        where: { status: { in: ["active", "pending"] } },
        orderBy: { roundNumber: "asc" },
        include: {
          recipient: { select: { id: true, displayName: true, phoneNumber: true } },
          contributions: {
            select: {
              id: true,
              contributorId: true,
              status: true,
              amount: true,
              paidAt: true,
              transactionRef: true,
            },
          },
        },
      },
    },
  });
  if (!group) throw new LedgerAccessError("Group not found", "not_found");

  const currentRound = group.rounds.find((r) => r.status === "active") ?? null;
  const nextRound = group.rounds.find((r) => r.status === "pending") ?? null;

  const canSeeAmounts =
    group.adminId === userId ||
    (currentRound !== null && currentRound.recipientId === userId);

  type RoundContrib = NonNullable<typeof currentRound>["contributions"][number];
  const paymentByContributor = new Map<string, RoundContrib>();
  if (currentRound) {
    for (const c of currentRound.contributions) {
      paymentByContributor.set(c.contributorId, c);
    }
  }

  const members = group.members.map((m) => {
    const contrib = paymentByContributor.get(m.userId);
    const paid = !!contrib && (contrib.status === "confirmed" || contrib.status === "paid_out");
    return {
      userId: m.userId,
      displayName: m.user.displayName,
      phoneNumber: maskPhone(m.user.phoneNumber, userId === m.userId || group.adminId === userId),
      payoutPosition: m.payoutPosition,
      paid,
      paidAt: contrib?.paidAt?.toISOString() ?? null,
      // Per-user amount is only shown to the recipient + admin.
      amount: canSeeAmounts ? contrib?.amount?.toString() ?? null : null,
      // Mobile ref is only shown to the member themselves + admin.
      mobileRef:
        userId === m.userId || group.adminId === userId
          ? contrib?.transactionRef ?? null
          : null,
      isNextPayoutRecipient:
        currentRound !== null && currentRound.recipientId === m.userId,
    };
  });

  const paidCount = members.filter((m) => m.paid).length;
  const totalMembers = members.length;

  if (currentRound && (!currentRound.dueDate || !currentRound.recipient)) {
    throw new Error('Round is not yet open');
  }
  if (nextRound && !nextRound.recipient) {
    throw new Error('Next round has no recipient');
  }

  return {
    groupId: group.id,
    groupName: group.name,
    contributionAmount: group.contributionAmount.toString(),
    currency: group.currency,
    totalMembers,
    paidCount,
    currentRound: currentRound
      ? {
          id: currentRound.id,
          roundNumber: currentRound.roundNumber,
          dueDate: currentRound.dueDate!.toISOString(),
          recipient: {
            userId: currentRound.recipient!.id,
            displayName: currentRound.recipient!.displayName,
          },
          // Round totals revealed only to admin + recipient.
          totalExpected: canSeeAmounts
            ? currentRound.totalExpected.toString()
            : null,
          totalCollected: canSeeAmounts
            ? currentRound.totalCollected.toString()
            : null,
        }
      : null,
    nextPayoutRecipient: nextRound
      ? {
          roundNumber: nextRound.roundNumber,
          userId: nextRound.recipient!.id,
          displayName: nextRound.recipient!.displayName,
        }
      : null,
    members,
  };
}

/**
 * Simple trailing-digit mask for members viewing other members' phones.
 * Callers always see their own phone and admins always see full numbers.
 */
function maskPhone(phone: string, reveal: boolean): string {
  if (reveal) return phone;
  if (phone.length < 4) return "•••";
  return `${phone.slice(0, 4)}••••${phone.slice(-2)}`;
}
