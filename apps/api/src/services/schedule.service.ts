import { prisma } from "../lib/prisma.js";
import type { PayoutSchedule } from "@prisma/client";

type PrismaTransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Generate the full PayoutSchedule for a group and upsert all future SusuRound
 * records (rounds 2..totalRounds). Called inside the activateGroup transaction
 * for every group, whatever its slotsPerMember (1..5).
 *
 * Payout order: groups with 3+ slots get a random order (see below); groups
 * with 1–2 slots keep the payoutPosition order the admin assigned.
 * Round 1 already exists — its recipientId is updated to match the schedule.
 * Rounds 2+ are created with dueDate=null; the disburse_payout DB function sets
 * dueDate when it opens each round.
 */
export async function generatePayoutSchedule(
  groupId: string,
  tx: PrismaTransactionClient,
): Promise<{ totalRounds: number; schedule: PayoutSchedule[] }> {
  // 1. Fetch the group
  const group = await tx.susuGroup.findUniqueOrThrow({
    where: { id: groupId },
    select: { id: true, slotsPerMember: true, maxMembers: true, contributionAmount: true },
  });

  // 3. Validate slotsPerMember
  if (!Number.isInteger(group.slotsPerMember) || group.slotsPerMember < 1 || group.slotsPerMember > 5) {
    throw new Error(`slotsPerMember must be an integer from 1 to 5 (got ${group.slotsPerMember})`);
  }

  // 2. Fetch active members ordered by payoutPosition
  const members = await tx.groupMember.findMany({
    where: { groupId, status: "active" },
    orderBy: { payoutPosition: "asc" },
  });

  const memberCount = members.length;

  // 3. Validate member count and positions
  if (memberCount !== group.maxMembers) {
    throw new Error(
      `Member count (${memberCount}) does not match maxMembers (${group.maxMembers})`,
    );
  }
  if (members.some((m) => m.payoutPosition === null)) {
    throw new Error("All active members must have a payoutPosition assigned before scheduling");
  }

  // 4. Total rounds = members × slots
  const totalRounds = memberCount * group.slotsPerMember;

  // 6. Payout order. Multi-slot circles (3+) randomise with Fisher-Yates —
  //    payout order, not invite order. Smaller circles keep the admin-assigned
  //    payoutPosition order (members are already sorted by it above).
  const shuffled = [...members];
  if (group.slotsPerMember >= 3) {
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  }

  // 5. Build payout assignment
  //    Slot s, member index m → roundNumber = m + (s-1)*memberCount + 1
  //    Each member receives exactly one payout per slot, evenly spaced.
  const scheduleRows: Array<{
    groupId: string;
    userId: string;
    slotNumber: number;
    roundNumber: number;
  }> = [];

  for (let s = 1; s <= group.slotsPerMember; s++) {
    for (let m = 0; m < memberCount; m++) {
      scheduleRows.push({
        groupId,
        userId: shuffled[m].userId,
        slotNumber: s,
        roundNumber: m + (s - 1) * memberCount + 1,
      });
    }
  }

  // 7. Insert all PayoutSchedule records in one createMany
  await tx.payoutSchedule.createMany({ data: scheduleRows });

  const recipientByRound = new Map(scheduleRows.map((r) => [r.roundNumber, r.userId]));

  // 9. Update round 1's recipientId to match the shuffled schedule
  await tx.susuRound.updateMany({
    where: { groupId, roundNumber: 1 },
    data: { recipientId: recipientByRound.get(1)! },
  });

  const totalExpected = group.contributionAmount.mul(group.maxMembers);

  // 8. Upsert rounds 2..totalRounds. dueDate stays null until the round opens
  //    (disburse_payout stamps it when the previous round is paid out).
  for (let r = 2; r <= totalRounds; r++) {
    await tx.susuRound.upsert({
      where: { groupId_roundNumber: { groupId, roundNumber: r } },
      create: {
        groupId,
        roundNumber: r,
        recipientId: recipientByRound.get(r)!,
        status: "pending",
        dueDate: null,
        totalExpected,
        totalCollected: 0,
      },
      update: {
        recipientId: recipientByRound.get(r)!,
        status: "pending",
      },
    });
  }

  // 10. Return the persisted schedule rows
  const schedule = await tx.payoutSchedule.findMany({
    where: { groupId },
    orderBy: [{ slotNumber: "asc" }, { roundNumber: "asc" }],
  });

  return { totalRounds, schedule };
}

/**
 * When a member misses a payment, forfeit their next upcoming payout slot.
 * Called inside markOverdueContributionsAsMissed — uses the provided transaction.
 *
 * recipientId on SusuRound needs String? in the schema for the null assignment
 * to be type-safe — cast until that migration lands.
 */
export async function forfeitNextSlot(
  groupId: string,
  userId: string,
  missedRoundNumber: number,
  tx: PrismaTransactionClient,
): Promise<{ forfeited: boolean; slotNumber: number | null; roundNumber: number | null }> {
  // 1. Find the earliest scheduled slot after the missed round
  const nextSlot = await tx.payoutSchedule.findFirst({
    where: {
      groupId,
      userId,
      status: "scheduled",
      roundNumber: { gt: missedRoundNumber },
    },
    orderBy: { roundNumber: "asc" },
  });

  // 2. Nothing to forfeit
  if (!nextSlot) {
    return { forfeited: false, slotNumber: null, roundNumber: null };
  }

  // 3. Mark the schedule slot as forfeited
  await tx.payoutSchedule.update({
    where: { id: nextSlot.id },
    data: { status: "forfeited" },
  });

  // 4. Mark the corresponding round as forfeited and clear the recipient
  await tx.susuRound.update({
    where: { groupId_roundNumber: { groupId, roundNumber: nextSlot.roundNumber } },
    data: {
      status: "forfeited",
      recipientId: null,
    },
  });

  // 5. Audit trail
  await tx.auditLog.create({
    data: {
      actorId: null,
      action: "slot_forfeited",
      entityType: "PayoutSchedule",
      entityId: nextSlot.id,
      metadata: {
        userId,
        groupId,
        slotNumber: nextSlot.slotNumber,
        roundNumber: nextSlot.roundNumber,
        missedRoundNumber,
        reason: "missed_payment",
      },
    },
  });

  // 6. Return result
  return { forfeited: true, slotNumber: nextSlot.slotNumber, roundNumber: nextSlot.roundNumber };
}
