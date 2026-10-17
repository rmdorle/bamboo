import type { Prisma } from "@prisma/client";
import { paybillNumber } from "../lib/paymentConfig.js";
import { prisma } from "../lib/prisma.js";
import { sendSMS } from "./sms.service.js";
import {
  getSession,
  putSession,
  dropSession,
  recordSessionStep,
  type UssdSessionState,
} from "./ussdSession.service.js";

// The exact shape `route()` loads via prisma.groupMember.findMany. Declared
// once so helper functions can be typed precisely against it.
const membershipInclude = {
  group: {
    include: {
      rounds: {
        where: { status: "active" as const },
        take: 1,
        include: {
          recipient: { select: { displayName: true, phoneNumber: true } },
          contributions: {
            select: { status: true, amount: true, contributorId: true },
          },
        },
      },
      members: {
        where: { status: "active" as const },
        include: { user: { select: { displayName: true, phoneNumber: true } } },
        orderBy: { payoutPosition: "asc" as const },
      },
    },
  },
} satisfies Prisma.GroupMemberInclude;

type Membership = Prisma.GroupMemberGetPayload<{ include: typeof membershipInclude }>;

export const USSD_MAX_CHARS = 182;

export interface UssdRequest {
  sessionId: string;
  serviceCode: string;
  phoneNumber: string;
  /** Africa's Talking accumulates each user key press joined by `*`. */
  text: string;
}

export interface UssdResponse {
  body: string; // starts with "CON " or "END "
  ended: boolean;
}

function con(message: string): UssdResponse {
  return { body: truncate(`CON ${message}`), ended: false };
}
function end(message: string): UssdResponse {
  return { body: truncate(`END ${message}`), ended: true };
}

function truncate(s: string): string {
  if (s.length <= USSD_MAX_CHARS) return s;
  return s.slice(0, USSD_MAX_CHARS - 1);
}

/** Parse AT's text field into an array of key presses. "" → []. */
function parsePath(text: string): string[] {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return [];
  return trimmed.split("*");
}

function fmtAmount(amount: string | number | { toString(): string }, currency: string): string {
  const n = typeof amount === "number" ? amount : Number(amount.toString());
  const s = n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return currency === "USD" ? `$${s}` : `${s} ${currency}`;
}

function shortDate(d: Date): string {
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Main entrypoint. Africa's Talking hits /api/v1/ussd, we route based on the
 * current menu path. Every turn:
 *   1. Load (or create) the session + resolve the user from their phone
 *   2. Dispatch by path depth + current input
 *   3. Persist the updated session in Redis (2m TTL)
 *   4. Upsert the audit row in ussd_sessions
 */
export async function handleUssd(req: UssdRequest): Promise<UssdResponse> {
  const path = parsePath(req.text);
  const user = await prisma.user.findUnique({
    where: { phoneNumber: req.phoneNumber },
  });

  // Load or init session state.
  let state: UssdSessionState | null = await getSession(req.sessionId);
  if (!state) {
    state = {
      sessionId: req.sessionId,
      phoneNumber: req.phoneNumber,
      userId: user?.id ?? null,
      startedAt: Date.now(),
      lastTouchedAt: Date.now(),
      selectedGroupId: null,
    };
  }
  state.userId = user?.id ?? state.userId;

  // Dispatch.
  const response = await route({
    user,
    state,
    path,
  });

  // Persist.
  if (response.ended) {
    await dropSession(req.sessionId);
  } else {
    await putSession(state);
  }
  await recordSessionStep({
    sessionId: req.sessionId,
    phoneNumber: req.phoneNumber,
    userId: user?.id ?? null,
    serviceCode: req.serviceCode,
    menuPath: path,
    lastInput: path[path.length - 1] ?? null,
    endedAt: response.ended ? new Date() : null,
    endedReason: response.ended ? "completed" : null,
  });

  return response;
}

async function route(ctx: {
  user: Awaited<ReturnType<typeof prisma.user.findUnique>> | null;
  state: UssdSessionState;
  path: string[];
}): Promise<UssdResponse> {
  const { user, state, path } = ctx;

  if (!user) {
    return end("Phone not registered with Bamboo. Download the app or call support on 0555000100.");
  }

  // Resolve active groups once — most menu branches need them.
  const memberships: Membership[] = await prisma.groupMember.findMany({
    where: { userId: user.id, status: "active", group: { status: "active" } },
    include: membershipInclude,
  });

  // Helper: pick the caller's own contribution off a round's contributions[].
  const ownContribution = (
    round: Membership["group"]["rounds"][number],
  ) => round.contributions.find((c) => c.contributorId === user.id) ?? null;

  // ---- Root menu ----
  if (path.length === 0) {
    return con(
      [
        "Welcome to Bamboo",
        "1. Check my balance",
        "2. View my group",
        "3. Confirm my payment",
        "4. My payout position",
        "5. Contact support",
      ].join("\n"),
    );
  }

  const top = path[0];

  // ---- 1. Check balance ----
  if (top === "1") {
    if (memberships.length === 0) {
      return end("You're not in any active Circle yet.");
    }
    const lines = memberships.slice(0, 3).map((m) => {
      const round = m.group.rounds[0];
      const mine = round ? ownContribution(round) : null;
      const paid = mine?.status === "confirmed" || mine?.status === "paid_out" ? "PAID" : "DUE";
      return `${truncName(m.group.name, 14)}: ${paid}`;
    });
    return end(["Your Circles:", ...lines].join("\n"));
  }

  // ---- 2. View my group ----
  if (top === "2") {
    const selected = await selectGroup({ memberships, state, path, startIndex: 1 });
    if (selected.prompt) return selected.prompt;
    const { group, membership } = selected.resolved;

    // path[0]='2', (maybe group choice at path[1]), then submenu key at next index
    const subIndex = selected.subPathStart;
    const round = group.rounds[0];

    // 2.x root: group overview + submenu
    if (path.length === subIndex) {
      const dead = round?.dueDate ? shortDate(round.dueDate) : "n/a";
      return con(
        [
          `${truncName(group.name, 20)} - Round ${round?.roundNumber ?? "-"} of ${group.maxMembers}`,
          `Deadline: ${dead}`,
          "1. See who has paid",
          "2. See next payout recipient",
          "3. Request slot swap",
          "0. Back",
        ].join("\n"),
      );
    }

    const sub = path[subIndex];

    // 2.x.1 who has paid
    if (sub === "1") {
      if (!round) return end("No active round for this Circle.");
      const paidSet = new Set(
        (
          await prisma.contribution.findMany({
            where: { roundId: round.id, status: { in: ["confirmed", "paid_out"] } },
            select: { contributorId: true },
          })
        ).map((c) => c.contributorId),
      );
      const rows = group.members.slice(0, 6).map((m) => {
        const mark = paidSet.has(m.userId) ? "✓" : "…";
        return `${mark} ${truncName(m.user.displayName ?? m.user.phoneNumber, 14)}`;
      });
      const more = group.members.length > 6 ? `\n+${group.members.length - 6} more` : "";
      return end(`Round ${round.roundNumber} status:\n${rows.join("\n")}${more}`);
    }

    // 2.x.2 next payout recipient
    if (sub === "2") {
      if (!round) return end("No active round for this Circle.");
      const name = round.recipient?.displayName ?? round.recipient?.phoneNumber ?? 'Unknown';
      return end(
        `Round ${round.roundNumber} payout goes to ${truncName(name, 30)} on ${round.dueDate ? shortDate(round.dueDate) : 'n/a'}.`,
      );
    }

    // 2.x.3 slot swap
    if (sub === "3") {
      await prisma.auditLog.create({
        data: {
          actorId: user.id,
          action: "ussd.slot_swap_requested",
          entityType: "SusuGroup",
          entityId: group.id,
          metadata: { phoneNumber: user.phoneNumber, position: membership.payoutPosition },
        },
      });
      return end(
        "Slot swap request noted. Your Circle admin will contact you within 24h to arrange.",
      );
    }

    // 2.x.0 back
    if (sub === "0") {
      return con(
        [
          "Welcome to Bamboo",
          "1. Check my balance",
          "2. View my group",
          "3. Confirm my payment",
          "4. My payout position",
          "5. Contact support",
        ].join("\n"),
      );
    }

    return end("Invalid choice.");
  }

  // ---- 3. Confirm payment ----
  if (top === "3") {
    const selected = await selectGroup({ memberships, state, path, startIndex: 1 });
    if (selected.prompt) return selected.prompt;
    const { group } = selected.resolved;
    const round = group.rounds[0];
    if (!round) return end("No active round to pay.");

    const contribution = ownContribution(round);
    if (contribution?.status === "confirmed" || contribution?.status === "paid_out") {
      return end(`You've already paid for Round ${round.roundNumber}. Thank you.`);
    }

    const subIndex = selected.subPathStart;
    const payDest =
      user.mobileMoneyProvider === "lonestar" ? "MTN Lonestar" : "Orange Money";
    // Bamboo's paybill for that operator. This used to print the member's
    // OWN wallet number, i.e. "send the money to yourself".
    const payNumber =
      paybillNumber(user.mobileMoneyProvider === "lonestar" ? "mtn" : "orange") ??
      "Bamboo merchant number (see app)";

    if (path.length === subIndex) {
      return con(
        [
          `Your Round ${round.roundNumber} contribution is ${fmtAmount(group.contributionAmount, group.currency)}`,
          `Pay ${payDest} merchant ${payNumber} from this phone`,
          "Then:",
          "1. I have sent my payment",
          "0. Cancel",
        ].join("\n"),
      );
    }

    const sub = path[subIndex];
    if (sub === "1") {
      await prisma.auditLog.create({
        data: {
          actorId: user.id,
          action: "ussd.payment_notice",
          entityType: "SusuRound",
          entityId: round.id,
          metadata: {
            phoneNumber: user.phoneNumber,
            groupId: group.id,
            expected: group.contributionAmount.toString(),
          },
        },
      });
      return end(
        `Noted. We'll confirm automatically when ${payDest} notifies us. You'll get an SMS receipt.`,
      );
    }
    if (sub === "0") return end("Cancelled.");
    return end("Invalid choice.");
  }

  // ---- 4. Payout position ----
  if (top === "4") {
    if (memberships.length === 0) {
      return end("You're not in any active Circle yet.");
    }
    const rows = memberships.slice(0, 3).map((m) => {
      const round = m.group.rounds[0];
      return `${truncName(m.group.name, 14)}: pos ${m.payoutPosition}, round ${round?.roundNumber ?? "-"}`;
    });
    return end(["Your payout order:", ...rows].join("\n"));
  }

  // ---- 5. Contact support ----
  if (top === "5") {
    return end(
      "Call Bamboo support: 0555000100 (8am-6pm). Or SMS HELP to 6262 for a callback.",
    );
  }

  return end("Invalid choice. Dial again.");
}

// ---- Helpers ----

function truncName(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}

/**
 * When a user has multiple groups, show a selection menu. When they have
 * exactly one, auto-select it. Returns either a prompt response (to return
 * to the caller) or the resolved group + the index where the submenu path
 * starts.
 */
async function selectGroup(params: {
  memberships: Membership[];
  state: UssdSessionState;
  path: string[];
  startIndex: number;
}): Promise<
  | { prompt: UssdResponse; resolved?: undefined; subPathStart?: undefined }
  | {
      prompt?: undefined;
      resolved: { group: Membership["group"]; membership: Membership };
      subPathStart: number;
    }
> {
  const { memberships, state, path, startIndex } = params;
  if (memberships.length === 0) {
    return { prompt: { body: "END You're not in any active Circle yet.", ended: true } };
  }

  // Single group — auto-select, no extra menu.
  if (memberships.length === 1) {
    state.selectedGroupId = memberships[0]!.groupId;
    return {
      resolved: { group: memberships[0]!.group, membership: memberships[0]! },
      subPathStart: startIndex,
    };
  }

  // Multiple — need a selection at path[startIndex] (1-based index into memberships).
  const raw = path[startIndex];
  if (!raw) {
    const rows = memberships.slice(0, 5).map((m, i) => `${i + 1}. ${truncName(m.group.name, 18)}`);
    return { prompt: con(["Select Circle:", ...rows].join("\n")) };
  }
  const idx = Number(raw) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= memberships.length) {
    return { prompt: end("Invalid Circle number.") };
  }
  state.selectedGroupId = memberships[idx]!.groupId;
  return {
    resolved: { group: memberships[idx]!.group, membership: memberships[idx]! },
    subPathStart: startIndex + 1,
  };
}

/**
 * If Africa's Talking notifies us of a session timeout out-of-band, or our
 * route throws, fire a recovery SMS so the user knows what happened.
 */
export async function sendTimeoutRecoverySMS(phoneNumber: string): Promise<void> {
  try {
    await sendSMS(
      phoneNumber,
      "Your Bamboo USSD session timed out. Dial *384*12# again to continue.",
    );
  } catch (err) {
    console.error("[ussd] timeout SMS failed:", (err as Error).message);
  }
}
