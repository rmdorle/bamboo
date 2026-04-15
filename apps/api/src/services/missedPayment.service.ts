import { prisma } from "../lib/prisma.js";
import { sendSMS } from "./sms.service.js";
import type { Prisma } from "@prisma/client";

interface MissedPayment {
  member: {
    userId: string;
    phoneNumber: string;
    displayName: string | null;
  };
  group: {
    id: string;
    name: string;
    adminId: string;
    contributionAmount: string;
    currency: "USD" | "LRD";
    admin: {
      phoneNumber: string;
      displayName: string | null;
    };
  };
  round: {
    id: string;
    roundNumber: number;
    dueDate: Date;
    daysOverdue: number;
  };
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function lateMemberMessage(name: string | null, groupName: string, roundNumber: number, dueDate: Date): string {
  const who = name && name.trim().length > 0 ? name.split(" ")[0] : "friend";
  return `Hi ${who}, your payment for ${groupName} (Round ${roundNumber}) was due ${fmtDate(dueDate)} and hasn't been received. Please pay or contact your admin.`;
}

function adminMessage(memberName: string | null, groupName: string, roundNumber: number, dueDate: Date): string {
  return `${memberName ?? "A member"} has missed their payment for Round ${roundNumber} of ${groupName}. Due: ${fmtDate(dueDate)}.`;
}

export async function detectMissedPayments(): Promise<MissedPayment[]> {
  const now = new Date();

  const rounds = await prisma.susuRound.findMany({
    where: {
      status: { in: ["active", "pending"] },
      dueDate: { lt: now },
      group: { status: "active" },
    },
    include: {
      group: {
        include: {
          admin: { select: { phoneNumber: true, displayName: true } },
          members: {
            where: { status: "active" },
            include: {
              user: { select: { id: true, phoneNumber: true, displayName: true } },
            },
          },
        },
      },
      contributions: true,
    },
  });

  const results: MissedPayment[] = [];
  for (const round of rounds) {
    const confirmedContributorIds = new Set(
      round.contributions
        .filter((c) => c.status === "confirmed")
        .map((c) => c.contributorId),
    );
    const daysOverdue = Math.max(
      0,
      Math.floor((now.getTime() - round.dueDate.getTime()) / (24 * 60 * 60 * 1000)),
    );
    for (const m of round.group.members) {
      if (confirmedContributorIds.has(m.userId)) continue;
      results.push({
        member: {
          userId: m.userId,
          phoneNumber: m.user.phoneNumber,
          displayName: m.user.displayName,
        },
        group: {
          id: round.group.id,
          name: round.group.name,
          adminId: round.group.adminId,
          contributionAmount: round.group.contributionAmount.toString(),
          currency: round.group.currency,
          admin: round.group.admin,
        },
        round: {
          id: round.id,
          roundNumber: round.roundNumber,
          dueDate: round.dueDate,
          daysOverdue,
        },
      });
    }
  }
  return results;
}

export async function alertMissedPayment(entry: MissedPayment, actorId: string): Promise<void> {
  const lateMsg = lateMemberMessage(
    entry.member.displayName,
    entry.group.name,
    entry.round.roundNumber,
    entry.round.dueDate,
  );
  const adminMsg = adminMessage(
    entry.member.displayName,
    entry.group.name,
    entry.round.roundNumber,
    entry.round.dueDate,
  );

  await sendSMS(entry.member.phoneNumber, lateMsg);
  await sendSMS(entry.group.admin.phoneNumber, adminMsg);

  const metadata: Prisma.InputJsonValue = {
    groupId: entry.group.id,
    roundId: entry.round.id,
    memberUserId: entry.member.userId,
    daysOverdue: entry.round.daysOverdue,
    lateMemberPhone: entry.member.phoneNumber,
    adminPhone: entry.group.admin.phoneNumber,
  };

  // Two audit rows: one for the late member, one for the admin. Both atomic.
  await prisma.$transaction([
    prisma.auditLog.create({
      data: {
        actorId,
        action: "missed_payment_alert",
        entityType: "GroupMember",
        entityId: entry.member.userId,
        metadata,
      },
    }),
    prisma.auditLog.create({
      data: {
        actorId,
        action: "missed_payment_alert",
        entityType: "SusuGroup",
        entityId: entry.group.id,
        metadata,
      },
    }),
  ]);
}

export async function runMissedPaymentAlerts(actorId: string): Promise<number> {
  const misses = await detectMissedPayments();
  for (const m of misses) {
    try {
      await alertMissedPayment(m, actorId);
    } catch (err) {
      console.error("[missedPayments] alert failed:", err);
    }
  }
  console.log(`[missedPayments] Alerted ${misses.length} overdue members`);
  return misses.length;
}

/** List missed payments for a single group — admin dashboard feed. */
export async function getMissedPaymentsForGroup(
  groupId: string,
  requestingUserId: string,
) {
  const group = await prisma.susuGroup.findUnique({ where: { id: groupId } });
  if (!group) throw new Error("Group not found");
  if (group.adminId !== requestingUserId) {
    throw new Error("Only the group admin can view missed payments");
  }
  const all = await detectMissedPayments();
  return all.filter((m) => m.group.id === groupId);
}

/**
 * Resend a missed-payment reminder for a specific (pending OR missing) contribution context.
 * The :id path parameter can be either a Contribution id (the reminder is for its contributor)
 * or a "missed:{roundId}:{userId}" composite for truly missing records.
 */
export async function resendReminder(
  encodedId: string,
  requestingUserId: string,
): Promise<MissedPayment> {
  let roundId: string;
  let userId: string;

  if (encodedId.startsWith("missed:")) {
    const parts = encodedId.split(":");
    if (parts.length !== 3) throw new Error("Invalid reminder id");
    roundId = parts[1];
    userId = parts[2];
  } else {
    const contribution = await prisma.contribution.findUnique({
      where: { id: encodedId },
    });
    if (!contribution) throw new Error("Contribution not found");
    roundId = contribution.roundId;
    userId = contribution.contributorId;
  }

  const round = await prisma.susuRound.findUnique({
    where: { id: roundId },
    include: {
      group: {
        include: {
          admin: { select: { phoneNumber: true, displayName: true } },
        },
      },
    },
  });
  if (!round) throw new Error("Round not found");
  if (round.group.adminId !== requestingUserId) {
    throw new Error("Only the group admin can resend reminders");
  }

  const member = await prisma.user.findUnique({ where: { id: userId } });
  if (!member) throw new Error("Member not found");

  const daysOverdue = Math.max(
    0,
    Math.floor((Date.now() - round.dueDate.getTime()) / (24 * 60 * 60 * 1000)),
  );

  const entry: MissedPayment = {
    member: {
      userId: member.id,
      phoneNumber: member.phoneNumber,
      displayName: member.displayName,
    },
    group: {
      id: round.group.id,
      name: round.group.name,
      adminId: round.group.adminId,
      contributionAmount: round.group.contributionAmount.toString(),
      currency: round.group.currency,
      admin: round.group.admin,
    },
    round: {
      id: round.id,
      roundNumber: round.roundNumber,
      dueDate: round.dueDate,
      daysOverdue,
    },
  };

  await alertMissedPayment(entry, requestingUserId);
  return entry;
}
