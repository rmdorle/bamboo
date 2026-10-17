import { prisma } from "../lib/prisma.js";
import { sendSMS, templates } from "../services/sms.service.js";
import { recordLedgerEntry } from "../services/ledger.service.js";
import type { NotificationKind, Prisma } from "@prisma/client";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WINDOW_MS = 12 * HOUR_MS; // ±12h tolerance so a once-daily run catches every stage

/**
 * Pending round + member row expanded with everything the job needs to decide
 * what reminder to send next.
 */
interface PendingMember {
  round: {
    id: string;
    groupId: string;
    roundNumber: number;
    dueDate: Date;
  };
  group: {
    id: string;
    name: string;
    contributionAmount: string;
    currency: "USD" | "LRD";
  };
  member: {
    userId: string;
    displayName: string | null;
    phoneNumber: string;
  };
  groupMembers: Array<{
    userId: string;
    displayName: string | null;
    phoneNumber: string;
  }>;
}

/**
 * Load every active round whose group is active, and for each round return
 * the set of active members who have NOT yet confirmed a contribution.
 */
async function loadPendingMembers(): Promise<PendingMember[]> {
  const rounds = await prisma.susuRound.findMany({
    where: {
      status: "active",
      group: { status: "active" },
    },
    include: {
      group: {
        include: {
          members: {
            where: { status: "active" },
            include: {
              user: {
                select: { id: true, phoneNumber: true, displayName: true },
              },
            },
          },
        },
      },
      contributions: {
        select: { contributorId: true, status: true },
      },
    },
  });

  const out: PendingMember[] = [];
  for (const round of rounds) {
    if (!round.dueDate) continue;
    const confirmedSet = new Set(
      round.contributions
        .filter((c) => c.status === "confirmed" || c.status === "paid_out")
        .map((c) => c.contributorId),
    );
    const groupMembers = round.group.members.map((m) => ({
      userId: m.userId,
      displayName: m.user.displayName,
      phoneNumber: m.user.phoneNumber,
    }));

    for (const m of round.group.members) {
      if (confirmedSet.has(m.userId)) continue;
      out.push({
        round: {
          id: round.id,
          groupId: round.groupId,
          roundNumber: round.roundNumber,
          dueDate: round.dueDate!,
        },
        group: {
          id: round.group.id,
          name: round.group.name,
          contributionAmount: round.group.contributionAmount.toString(),
          currency: round.group.currency,
        },
        member: {
          userId: m.userId,
          displayName: m.user.displayName,
          phoneNumber: m.user.phoneNumber,
        },
        groupMembers,
      });
    }
  }
  return out;
}

function within(target: number, now: number, window = WINDOW_MS): boolean {
  return Math.abs(target - now) <= window;
}

/**
 * Send one notification, backed by the notifications table for idempotency
 * and delivery-status tracking. The unique index (userId, roundId, kind)
 * guarantees we can't double-send even under concurrent job runs.
 */
async function sendAndLog(params: {
  userId: string;
  phoneNumber: string;
  groupId: string | null;
  roundId: string | null;
  kind: NotificationKind;
  message: string;
}): Promise<"sent" | "skipped_duplicate" | "failed"> {
  // Reserve the slot first. If a row already exists for this (user, round, kind)
  // the unique constraint will throw P2002 and we skip.
  let row;
  try {
    row = await prisma.notification.create({
      data: {
        userId: params.userId,
        groupId: params.groupId,
        roundId: params.roundId,
        kind: params.kind,
        channel: "sms",
        deliveryStatus: "queued",
        message: params.message,
      },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return "skipped_duplicate";
    throw err;
  }

  try {
    await sendSMS(params.phoneNumber, params.message);
    await prisma.notification.update({
      where: { id: row.id },
      data: { deliveryStatus: "sent", sentAt: new Date() },
    });
    // Transparency ledger row — group members can see reminders were sent.
    if (params.groupId) {
      await recordLedgerEntry({
        groupId: params.groupId,
        memberId: params.userId,
        actionType: "reminder_triggered",
        roundNumber: null,
        metadata: { kind: params.kind, notificationId: row.id },
      });
    }
    return "sent";
  } catch (err) {
    await prisma.notification.update({
      where: { id: row.id },
      data: {
        deliveryStatus: "failed",
        errorMessage: (err as Error).message ?? "unknown",
      },
    });
    return "failed";
  }
}

interface JobCounts {
  reminder_72h: number;
  reminder_24h: number;
  reminder_dueday: number;
  late_flagged: number;
  late_broadcast: number;
  skipped_duplicate: number;
  failed: number;
}

/**
 * The scheduler entrypoint. Idempotent by design — safe to run multiple times
 * per day. Each (user, round, kind) pair sends at most once.
 *
 * Stages:
 *   1. reminder_72h   — 3 days before dueDate (±12h)
 *   2. reminder_24h   — 1 day  before dueDate (±12h)
 *   3. reminder_dueday— on dueDate itself (±12h)
 *   4. late_flagged   — 48h past dueDate with nothing confirmed — nudge the member
 *   5. late_broadcast — same trigger, fan-out to peers in the same group so
 *                       everyone knows why the payout is on hold
 *
 * Payout holds naturally: disburse_payout(group_id, round_number) asserts
 * every member has paid before moving any money. No partial release exists
 * in the codebase.
 */
export async function runDailyReminders(): Promise<JobCounts> {
  const now = Date.now();
  const counts: JobCounts = {
    reminder_72h: 0,
    reminder_24h: 0,
    reminder_dueday: 0,
    late_flagged: 0,
    late_broadcast: 0,
    skipped_duplicate: 0,
    failed: 0,
  };

  const pending = await loadPendingMembers();

  for (const p of pending) {
    const due = p.round.dueDate.getTime();
    const delta = due - now;

    // --- Pre-deadline reminders ---
    let kind: NotificationKind | null = null;
    let message: string | null = null;

    if (within(due - 3 * DAY_MS, now)) {
      kind = "reminder_72h";
      message = templates.paymentDue72h(
        p.member.displayName,
        p.group.contributionAmount,
        p.group.currency,
        p.group.name,
        p.round.dueDate,
      );
    } else if (within(due - 1 * DAY_MS, now)) {
      kind = "reminder_24h";
      message = templates.paymentDue24h(
        p.member.displayName,
        p.group.contributionAmount,
        p.group.currency,
        p.group.name,
        p.round.dueDate,
      );
    } else if (within(due, now)) {
      kind = "reminder_dueday";
      message = templates.paymentDueToday(
        p.member.displayName,
        p.group.contributionAmount,
        p.group.currency,
        p.group.name,
      );
    }

    if (kind && message) {
      const result = await sendAndLog({
        userId: p.member.userId,
        phoneNumber: p.member.phoneNumber,
        groupId: p.group.id,
        roundId: p.round.id,
        kind,
        message,
      });
      if (result === "sent") counts[kind]++;
      else if (result === "skipped_duplicate") counts.skipped_duplicate++;
      else counts.failed++;
    }

    // --- 48h grace → late flag + transparent broadcast ---
    const hoursPastDeadline = -delta / HOUR_MS;
    if (hoursPastDeadline >= 48) {
      // 4a. late_flagged → nudge the late member themselves (once per round)
      const flagResult = await sendAndLog({
        userId: p.member.userId,
        phoneNumber: p.member.phoneNumber,
        groupId: p.group.id,
        roundId: p.round.id,
        kind: "late_flagged",
        message: templates.lateFlaggedSelf(
          p.member.displayName,
          p.group.contributionAmount,
          p.group.currency,
          p.group.name,
        ),
      });
      if (flagResult === "sent") counts.late_flagged++;
      else if (flagResult === "skipped_duplicate") counts.skipped_duplicate++;
      else counts.failed++;

      // 4b. late_broadcast → transparent fan-out to every OTHER group member.
      // Unique(userId, roundId, kind) means each peer gets one broadcast per
      // round, covering as many late members as land during that round.
      for (const peer of p.groupMembers) {
        if (peer.userId === p.member.userId) continue;
        const broadcast = await sendAndLog({
          userId: peer.userId,
          phoneNumber: peer.phoneNumber,
          groupId: p.group.id,
          roundId: p.round.id,
          kind: "late_broadcast",
          message: templates.lateBroadcastToPeer(
            peer.displayName,
            p.member.displayName,
            p.group.name,
          ),
        });
        if (broadcast === "sent") counts.late_broadcast++;
        else if (broadcast === "skipped_duplicate") counts.skipped_duplicate++;
        else counts.failed++;
      }
    }
  }

  console.log(
    `[notifications.job] 72h=${counts.reminder_72h} 24h=${counts.reminder_24h} dueday=${counts.reminder_dueday} ` +
      `late_flagged=${counts.late_flagged} late_broadcast=${counts.late_broadcast} ` +
      `duplicate=${counts.skipped_duplicate} failed=${counts.failed}`,
  );
  return counts;
}

/**
 * Admin preview — shows which reminders the scheduler WOULD send on its next
 * run, without actually sending anything or writing notification rows.
 * Used by GET /api/v1/admin/notifications/preview.
 */
export interface ReminderPreviewEntry {
  kind: NotificationKind;
  userId: string;
  phoneNumber: string;
  displayName: string | null;
  groupName: string;
  dueDate: Date;
}

export async function previewNotifications(): Promise<{
  upcoming: ReminderPreviewEntry[];
  late: ReminderPreviewEntry[];
  total: number;
}> {
  const now = Date.now();
  const pending = await loadPendingMembers();
  const upcoming: ReminderPreviewEntry[] = [];
  const late: ReminderPreviewEntry[] = [];

  for (const p of pending) {
    const due = p.round.dueDate.getTime();
    const base = {
      userId: p.member.userId,
      phoneNumber: p.member.phoneNumber,
      displayName: p.member.displayName,
      groupName: p.group.name,
      dueDate: p.round.dueDate,
    };
    if (within(due - 3 * DAY_MS, now)) upcoming.push({ kind: "reminder_72h", ...base });
    else if (within(due - 1 * DAY_MS, now)) upcoming.push({ kind: "reminder_24h", ...base });
    else if (within(due, now)) upcoming.push({ kind: "reminder_dueday", ...base });
    if ((now - due) / HOUR_MS >= 48) late.push({ kind: "late_flagged", ...base });
  }

  // Exclude rows already sent — keeps the preview honest w.r.t. idempotency.
  const candidates: Array<ReminderPreviewEntry> = [...upcoming, ...late];
  if (candidates.length === 0) return { upcoming: [], late: [], total: 0 };

  const existing = await prisma.notification.findMany({
    where: {
      OR: candidates.map((c) => ({
        userId: c.userId,
        roundId: null,
        kind: c.kind,
      })) as Prisma.NotificationWhereInput[],
    },
    select: { userId: true, kind: true },
  });
  const already = new Set(existing.map((e) => `${e.userId}:${e.kind}`));
  const filter = (e: ReminderPreviewEntry) => !already.has(`${e.userId}:${e.kind}`);

  const filteredUpcoming = upcoming.filter(filter);
  const filteredLate = late.filter(filter);
  return {
    upcoming: filteredUpcoming,
    late: filteredLate,
    total: filteredUpcoming.length + filteredLate.length,
  };
}
