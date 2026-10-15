import { prisma } from "../lib/prisma.js";
import { sendSMS } from "./sms.service.js";
import type { Prisma } from "@prisma/client";
import { classifyAndPersistExit } from "./exitClassification/service.js";
import { enqueueScoreRecompute } from "../jobs/scoreRecompute.enqueue.js";
import { forfeitNextSlot } from "./schedule.service.js";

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

/** Grace period after dueDate before a pending contribution is marked missed. */
const MISSED_GRACE_HOURS = 24;

/**
 * Mark all pending contributions as 'missed' where the grace window has
 * elapsed.  Idempotent — calling twice does not double-mark.
 *
 * H-2 fix: after flipping contributions to 'missed', this function:
 *   1. Enqueues a high-priority Circle Score recompute for every affected user
 *      so scores reflect the new miss immediately (not on the next hourly tick).
 *   2. For affected members who have received their payout (payoutReceivedAt IS
 *      NOT NULL), calls classifyAndPersistExit synchronously BEFORE enqueuing
 *      the recompute so that the score worker sees the updated exit classification
 *      when it runs.
 *
 * classifyAndPersistExit itself enqueues a recompute, so users on the
 * post-payout path get one recompute (from classify) rather than two.
 */
export async function markOverdueContributionsAsMissed(): Promise<number> {
  const cutoff = new Date(Date.now() - MISSED_GRACE_HOURS * 60 * 60 * 1000);

  // --- Step 1: identify affected members before the update ---
  // We need (userId, groupMemberId, payoutReceivedAt) to run classification.
  const affectedMembers = await prisma.groupMember.findMany({
    where: {
      status: "active",
      group: { status: "active" },
      user: {
        contributions: {
          some: {
            status: "pending",
            round: {
              dueDate: { lt: cutoff },
              status: { in: ["active", "pending"] },
              group: { status: "active" },
            },
          },
        },
      },
    },
    select: {
      id: true,
      userId: true,
      payoutReceivedAt: true,
    },
  });

  // --- Step 2: flip contributions to 'missed' ---
  const result = await prisma.contribution.updateMany({
    where: {
      status: "pending",
      round: {
        dueDate: { lt: cutoff },
        status: { in: ["active", "pending"] },
        group: { status: "active" },
      },
    },
    data: { status: "missed" },
  });

  if (result.count === 0) return 0;

  console.log(`[missedPayments] Marked ${result.count} contributions as missed`);

  // --- Addition A: set latenessRatio = 1.0 on the newly missed contributions ---
  // Fetch IDs + round context for contributions that are now missed and have no
  // latenessRatio yet (idempotent: latenessRatio: null guard prevents overwrites).
  const missedContributions = await prisma.contribution.findMany({
    where: {
      status: "missed",
      latenessRatio: null,
      round: {
        dueDate: { lt: cutoff },
        status: { in: ["active", "pending"] },
        group: { status: "active" },
      },
    },
    select: {
      id: true,
      contributorId: true,
      round: { select: { groupId: true, roundNumber: true } },
    },
  });
  const affectedContributionIds = missedContributions.map((c) => c.id);

  if (affectedContributionIds.length > 0) {
    await prisma.contribution.updateMany({
      where: { id: { in: affectedContributionIds }, latenessRatio: null },
      data: { latenessRatio: 1.0 },
    });
  }

  // --- Addition B: forfeit next payout slot for each affected member ---
  // Build userId → { groupId, roundNumber } from the missed contributions.
  // First contribution wins if a user missed rounds in multiple groups.
  const missedRoundByUser = new Map<string, { groupId: string; roundNumber: number }>();
  for (const c of missedContributions) {
    if (!missedRoundByUser.has(c.contributorId)) {
      missedRoundByUser.set(c.contributorId, {
        groupId: c.round.groupId,
        roundNumber: c.round.roundNumber,
      });
    }
  }

  await Promise.allSettled(
    affectedMembers.map(async (m) => {
      const roundInfo = missedRoundByUser.get(m.userId);
      if (!roundInfo) return;
      try {
        const forfeit = await prisma.$transaction((tx) =>
          forfeitNextSlot(roundInfo.groupId, m.userId, roundInfo.roundNumber, tx),
        );
        if (forfeit.forfeited) {
          console.log(
            `[missedPayments] forfeited slot ${forfeit.slotNumber} (round ${forfeit.roundNumber}) for userId=${m.userId}`,
          );
        }
      } catch (err) {
        console.error(
          `[missedPayments] forfeitNextSlot failed for userId=${m.userId}:`,
          (err as Error).message,
        );
      }
    }),
  );

  // --- Step 3: classify + enqueue recomputes ---
  // Deduplicate members (a member could theoretically appear multiple times).
  const seen = new Set<string>();
  const postPayoutMemberIds: string[] = [];
  const otherUserIds: string[] = [];

  for (const m of affectedMembers) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);

    if (m.payoutReceivedAt !== null) {
      postPayoutMemberIds.push(m.id);
    } else {
      otherUserIds.push(m.userId);
    }
  }

  // For post-payout members: classify synchronously (which also enqueues recompute)
  await Promise.allSettled(
    postPayoutMemberIds.map(async (memberId) => {
      try {
        await classifyAndPersistExit(memberId);
      } catch (err) {
        console.error(`[missedPayments] classifyAndPersistExit failed for ${memberId}:`, (err as Error).message);
        // Fallback: at least enqueue the recompute even if classification failed
        const member = affectedMembers.find((m) => m.id === memberId);
        if (member) {
          await enqueueScoreRecompute(member.userId, {
            priority: 8,
            reason: "missed_payment_classified",
          });
        }
      }
    }),
  );

  // For non-post-payout members: just enqueue recompute
  await Promise.allSettled(
    otherUserIds.map((userId) =>
      enqueueScoreRecompute(userId, {
        priority: 8,
        reason: "missed_payment",
      }),
    ),
  );

  return result.count;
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
    const paidContributorIds = new Set(
      round.contributions
        .filter((c) => ["confirmed", "cured", "paid_out"].includes(c.status))
        .map((c) => c.contributorId),
    );
    if (!round.dueDate) continue;
    const daysOverdue = Math.max(
      0,
      Math.floor((now.getTime() - round.dueDate.getTime()) / (24 * 60 * 60 * 1000)),
    );
    for (const m of round.group.members) {
      if (paidContributorIds.has(m.userId)) continue;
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
          dueDate: round.dueDate!,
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

  // If a payout slot was forfeited in this same job run, send a second SMS.
  try {
    const forfeitedSlot = await prisma.payoutSchedule.findFirst({
      where: {
        groupId: entry.group.id,
        userId: entry.member.userId,
        status: 'forfeited',
        updatedAt: { gte: new Date(Date.now() - 60 * 1000) },
      },
    });
    if (forfeitedSlot) {
      const user = await prisma.user.findUnique({
        where: { id: entry.member.userId },
        select: { currentScore: true },
      });
      const reliabilityPct = Math.round((user?.currentScore ?? 600) / 10);
      await sendSMS(
        entry.member.phoneNumber,
        `Your next payout slot (Round ${forfeitedSlot.roundNumber}) has been forfeited due to a missed payment. Your reliability score is now ${reliabilityPct}%.`,
      );
    }
  } catch (err) {
    console.error('[missedPayments] forfeiture SMS failed:', err);
  }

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
  // First, persist the missed status so Circle Score data is accurate.
  await markOverdueContributionsAsMissed();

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

  if (!round.dueDate) throw new Error('Round has no due date');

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
      dueDate: round.dueDate!,
      daysOverdue,
    },
  };

  await alertMissedPayment(entry, requestingUserId);
  return entry;
}
