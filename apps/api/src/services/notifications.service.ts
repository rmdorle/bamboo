import type { NotificationKind, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { sendSMS } from "./sms.service.js";
import { sendPush, revokeTokens } from "./fcm.service.js";
import { getUsdToLrd } from "./exchangeRate.service.js";

// ---- Retry policy ---------------------------------------------------------

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 60_000; // 1 minute
const BACKOFF_FACTOR = 4; // 1m → 4m → 16m

function backoffFor(attempt: number): Date {
  const delay = BACKOFF_BASE_MS * Math.pow(BACKOFF_FACTOR, Math.max(0, attempt - 1));
  return new Date(Date.now() + delay);
}

// ---- Copy -----------------------------------------------------------------

export interface NotificationParams {
  amount?: string | number;
  currency?: "USD" | "LRD";
  roundNumber?: number;
  groupName?: string;
  recipientName?: string;
  lateMemberName?: string;
  mobileProvider?: "MTN" | "Orange";
  payoutNumber?: string; // opaque nickname (e.g. "MTN wallet") — NEVER the full msisdn
  nextRoundDate?: string;
  rejectionReason?: string;
  swapRequesterName?: string;
  newPosition?: number;
}

const SENSITIVE_AMOUNT_KINDS: NotificationKind[] = [
  // For these kinds the recipient personally made/received this specific
  // amount — sending the figure is fine.
  "contribution_received",
  "payout_sent",
];

/**
 * Render the plain-text message for a given kind. All English (en) for now;
 * a language field on users.language gates future translations.
 *
 * Privacy rules applied here:
 *   - Never include the full msisdn or any account number. Use a provider
 *     nickname like "your MTN wallet" or a masked tail if absolutely needed.
 *   - Never include wallet balances. Only per-event figures the user
 *     already knows (their own contribution amount, their payout).
 */
function render(kind: NotificationKind, p: NotificationParams, usdToLrd: number): { title: string; body: string } {
  const amt = formatAmount(p.amount, p.currency, usdToLrd);
  const group = p.groupName ?? "your Circle";
  switch (kind) {
    // ---- Payment events ----
    case "contribution_received":
      return {
        title: "Payment confirmed",
        body: `Your ${amt} payment for round ${p.roundNumber} has been confirmed ✓`,
      };

    case "payout_sent":
      return {
        title: "Payout sent",
        body: `Congratulations ${p.recipientName ?? ""}! ${amt} has been sent to your ${p.mobileProvider ?? "mobile money"} wallet.`.replace(/\s+/g, " "),
      };

    case "payout_received_group":
      return {
        title: `Round ${p.roundNumber} complete`,
        body: `${p.recipientName ?? "A member"} received their payout for round ${p.roundNumber}. Next round starts ${p.nextRoundDate ?? "soon"}.`,
      };

    // ---- Reminders ----
    case "reminder_3_days":
      return {
        title: "Payment due soon",
        body: `Reminder: ${amt} due in 3 days for ${group}.`,
      };

    case "reminder_1_day":
      return {
        title: "Payment due tomorrow",
        body: `Due tomorrow: ${amt} for ${group}. Pay to your ${p.mobileProvider ?? "mobile money"} number.`,
      };

    case "reminder_day_of":
      return {
        title: "Payment due today",
        body: `Due today: your ${amt} contribution for ${group}.`,
      };

    case "member_late":
      return {
        title: "Payout on hold",
        body: `${p.lateMemberName ?? "A member"} in your group has not paid. Payout is on hold until all members contribute.`,
      };

    // ---- Group events ----
    case "slot_swap_requested":
      return {
        title: "Slot swap request",
        body: `${p.swapRequesterName ?? "A member"} wants to swap payout positions with you. Reply YES to accept.`,
      };

    case "slot_swap_confirmed":
      return {
        title: "Slot swap confirmed",
        body: `Slot swap confirmed. Your new payout position is ${p.newPosition}.`,
      };

    // ---- Identity events ----
    case "kyc_approved":
      return {
        title: "Identity verified",
        body: "Your identity has been verified. You can now join a Bamboo Circle.",
      };

    case "kyc_rejected":
      return {
        title: "Identity verification needed",
        body: `KYC rejected: ${p.rejectionReason ?? "documents unclear"}. Please resubmit in the app.`,
      };

    // Legacy aliases — map to the new copy so callers that still emit these
    // don't get silent misses.
    case "reminder_72h":
      return render("reminder_3_days", p, usdToLrd);
    case "reminder_24h":
      return render("reminder_1_day", p, usdToLrd);
    case "reminder_dueday":
      return render("reminder_day_of", p, usdToLrd);
    case "late_broadcast":
      return render("member_late", p, usdToLrd);
    case "late_flagged":
      return {
        title: "Your payment is overdue",
        body: `Your ${amt} for ${group} is 48+ hours late. Your group is waiting — please pay today.`,
      };
  }
}

function formatAmount(amount: string | number | undefined, currency: "USD" | "LRD" | undefined, usdToLrd: number): string {
  if (amount === undefined) return "";
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n)) return String(amount);
  const lrd = currency === "LRD" ? n : n * usdToLrd;
  const usd = currency === "USD" ? n : n / usdToLrd;
  const lrdFmt = Math.round(lrd).toLocaleString("en-US");
  const usdFmt = usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `LRD ${lrdFmt} ($${usdFmt} USD)`;
}

// ---- Dispatcher -----------------------------------------------------------

export interface DispatchInput {
  userId: string;
  kind: NotificationKind;
  params: NotificationParams;
  groupId?: string | null;
  roundId?: string | null;
  contributionId?: string | null;
  /**
   * When set, (userId, roundId, kind) uniqueness enforces one-send semantics.
   * Caller is responsible for passing roundId for reminder-style events.
   */
}

export interface DispatchResult {
  sms: { notificationId: string; outcome: "sent" | "failed" | "skipped_duplicate" };
  push?: { notificationId: string; outcome: "sent" | "failed" | "not_registered" };
}

/**
 * Send a notification across every channel the user has opted into.
 * SMS: always. Push: when the user has at least one active device token.
 * Each channel gets its own `notifications` row so retry state is per-channel.
 *
 * Idempotency: the (userId, roundId, kind) unique index stops duplicates for
 * reminder-style events. Passing roundId=null (transactional events) allows
 * re-sends — caller should guard at its own level.
 */
export async function dispatch(input: DispatchInput): Promise<DispatchResult> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, phoneNumber: true, language: true },
  });
  if (!user) {
    throw new Error(`dispatch: user ${input.userId} not found`);
  }

  const usdToLrd = await getUsdToLrd();
  const { title, body } = render(input.kind, input.params, usdToLrd);

  // ---- SMS channel ----
  const sms = await dispatchOne({
    userId: input.userId,
    kind: input.kind,
    channel: "sms",
    groupId: input.groupId ?? null,
    roundId: input.roundId ?? null,
    contributionId: input.contributionId ?? null,
    message: body,
    deliver: () => sendSMS(user.phoneNumber, body).then(() => ({ ok: true as const })),
  });

  // ---- Push channel (only if user has an active device token) ----
  const tokenCount = await prisma.deviceToken.count({
    where: { userId: user.id, revokedAt: null },
  });

  let push: DispatchResult["push"];
  if (tokenCount > 0) {
    const row = await dispatchOne({
      userId: input.userId,
      kind: input.kind,
      channel: "push",
      groupId: input.groupId ?? null,
      roundId: input.roundId ?? null,
      contributionId: input.contributionId ?? null,
      message: body,
      deliver: async () => {
        const result = await sendPush({
          userId: input.userId,
          title,
          body,
          data: {
            kind: input.kind,
            groupId: input.groupId ?? "",
            roundId: input.roundId ?? "",
          },
        });
        if (result.invalidTokens.length) await revokeTokens(result.invalidTokens);
        return { ok: result.delivered };
      },
    });
    push = { notificationId: row.notificationId, outcome: row.outcome as "sent" | "failed" };
  } else {
    push = undefined;
  }

  return {
    sms: { notificationId: sms.notificationId, outcome: sms.outcome },
    push,
  };
}

async function dispatchOne(params: {
  userId: string;
  kind: NotificationKind;
  channel: "sms" | "push";
  groupId: string | null;
  roundId: string | null;
  contributionId: string | null;
  message: string;
  deliver: () => Promise<{ ok: boolean; error?: string }>;
}): Promise<{ notificationId: string; outcome: "sent" | "failed" | "skipped_duplicate" }> {
  // Reserve the row. Unique (userId, roundId, kind) may reject duplicates.
  let row;
  try {
    row = await prisma.notification.create({
      data: {
        userId: params.userId,
        groupId: params.groupId,
        roundId: params.roundId,
        contributionId: params.contributionId,
        kind: params.kind,
        channel: params.channel,
        deliveryStatus: "queued",
        message: params.message,
      },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      // For non-reminder kinds we don't have a naturally unique key, so the
      // duplicate index fires only for (userId, roundId, kind) combos. That
      // is correct: reminder re-sends are idempotent, transactional events
      // should pass roundId=null if they want to allow repeats.
      return { notificationId: "", outcome: "skipped_duplicate" };
    }
    throw err;
  }

  return tryDeliver(row.id, params.deliver);
}

async function tryDeliver(
  notificationId: string,
  deliver: () => Promise<{ ok: boolean; error?: string }>,
): Promise<{ notificationId: string; outcome: "sent" | "failed" }> {
  const now = new Date();
  try {
    const result = await deliver();
    if (!result.ok) throw new Error(result.error ?? "delivery returned not-ok");
    await prisma.notification.update({
      where: { id: notificationId },
      data: {
        deliveryStatus: "sent",
        attempts: { increment: 1 },
        lastAttemptAt: now,
        sentAt: now,
        nextAttemptAt: null,
      },
    });
    return { notificationId, outcome: "sent" };
  } catch (err) {
    const attempts = await prisma.notification
      .update({
        where: { id: notificationId },
        data: {
          deliveryStatus: "failed",
          attempts: { increment: 1 },
          lastAttemptAt: now,
          errorMessage: (err as Error).message?.slice(0, 500) ?? "unknown",
        },
        select: { attempts: true },
      })
      .then((r) => r.attempts);

    if (attempts < MAX_ATTEMPTS) {
      await prisma.notification.update({
        where: { id: notificationId },
        data: { nextAttemptAt: backoffFor(attempts) },
      });
    }
    return { notificationId, outcome: "failed" };
  }
}

// ---- Retry worker ---------------------------------------------------------

/**
 * Re-attempts failed notifications whose nextAttemptAt is due and whose
 * attempt count is below the cap. Call from a cron tick (every minute is
 * fine — the nextAttemptAt gate keeps it cheap).
 */
export async function processRetryQueue(): Promise<{ retried: number; succeeded: number }> {
  const due = await prisma.notification.findMany({
    where: {
      deliveryStatus: "failed",
      attempts: { lt: MAX_ATTEMPTS },
      nextAttemptAt: { lte: new Date() },
    },
    take: 100,
  });

  let succeeded = 0;
  for (const n of due) {
    const user = await prisma.user.findUnique({
      where: { id: n.userId },
      select: { phoneNumber: true },
    });
    if (!user) continue;

    const outcome = await tryDeliver(n.id, async () => {
      if (n.channel === "sms") {
        await sendSMS(user.phoneNumber, n.message);
        return { ok: true };
      }
      const result = await sendPush({
        userId: n.userId,
        title: n.message.slice(0, 60),
        body: n.message,
        data: { kind: n.kind, groupId: n.groupId ?? "", roundId: n.roundId ?? "" },
      });
      if (result.invalidTokens.length) await revokeTokens(result.invalidTokens);
      return { ok: result.delivered };
    });
    if (outcome.outcome === "sent") succeeded++;
  }

  return { retried: due.length, succeeded };
}

export const _internals = { MAX_ATTEMPTS, backoffFor };
