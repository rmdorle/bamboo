import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { runPayoutEngine } from "./payout.service.js";
import { recordLedgerEntry } from "./ledger.service.js";

export type WebhookProvider = "mtn" | "orange";

export interface WebhookInput {
  provider: WebhookProvider;
  senderPhone: string;
  amount: number;
  currency: "USD" | "LRD";
  transactionRef: string;
  receivedAt: Date;
}

export type WebhookOutcome =
  | { status: "confirmed"; contributionId: string; allPaid: boolean }
  | { status: "already_confirmed"; contributionId: string }
  | { status: "user_not_found" }
  | { status: "no_active_round" }
  | { status: "amount_mismatch"; expected: string; received: number }
  | { status: "not_a_member" };

const SYSTEM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

async function audit(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: { actorId, action, entityType, entityId, metadata },
  });
}

/**
 * End-to-end webhook pipeline. Runs in a single transaction so the confirm,
 * lock, and audit entries all commit together (or roll back together).
 * The payout engine is kicked off after commit to avoid long-running side
 * effects inside the transaction.
 */
export async function processWebhookPayment(input: WebhookInput): Promise<WebhookOutcome> {
  const paymentMethod = input.provider === "mtn" ? "lonestar" : "orange";
  const actorTag = `webhook.${input.provider}`;

  // Step 3: match phone → user
  const user = await prisma.user.findUnique({
    where: { phoneNumber: input.senderPhone },
  });

  if (!user) {
    await prisma.auditLog.create({
      data: {
        actorId: SYSTEM_ACTOR_ID,
        action: `${actorTag}.user_not_found`,
        entityType: "WebhookPayment",
        entityId: input.transactionRef,
        metadata: {
          senderPhone: input.senderPhone,
          amount: input.amount,
          currency: input.currency,
          receivedAt: input.receivedAt.toISOString(),
        },
      },
    });
    return { status: "user_not_found" };
  }

  const result = await prisma.$transaction(async (tx) => {
    // Duplicate detection by transactionRef — returns idempotently
    const duplicate = await tx.contribution.findFirst({
      where: { transactionRef: input.transactionRef, paymentMethod },
    });
    if (duplicate && duplicate.status === "confirmed") {
      await audit(
        tx,
        user.id,
        `${actorTag}.duplicate`,
        "Contribution",
        duplicate.id,
        {
          transactionRef: input.transactionRef,
          amount: input.amount,
          senderPhone: input.senderPhone,
        },
      );
      return { status: "already_confirmed", contributionId: duplicate.id } as const;
    }

    // Step 3 (cont.) → find the user's active group with an active round.
    // A user can technically be in several active groups; we resolve the one
    // whose current pending contribution matches the incoming amount. If
    // none match exactly we fall back to the single active group to return
    // a precise amount_mismatch response.
    const memberships = await tx.groupMember.findMany({
      where: {
        userId: user.id,
        status: "active",
        group: { status: "active" },
      },
      include: {
        group: {
          include: {
            rounds: {
              where: { status: "active" },
              orderBy: { roundNumber: "desc" },
              take: 1,
            },
          },
        },
      },
    });

    const candidates = memberships.flatMap((m) =>
      m.group.rounds.map((r) => ({ membership: m, round: r })),
    );

    if (candidates.length === 0) {
      await audit(tx, user.id, `${actorTag}.no_active_round`, "User", user.id, {
        senderPhone: input.senderPhone,
        amount: input.amount,
      });
      return { status: "no_active_round" } as const;
    }

    // Step 4: pick the candidate whose expected contribution matches exactly
    const matching = candidates.find(
      (c) => Number(c.membership.group.contributionAmount) === input.amount,
    );

    if (!matching) {
      const primary = candidates[0]!;
      await audit(
        tx,
        user.id,
        `${actorTag}.amount_mismatch`,
        "SusuGroup",
        primary.membership.groupId,
        {
          expected: primary.membership.group.contributionAmount.toString(),
          received: input.amount,
          roundId: primary.round.id,
          transactionRef: input.transactionRef,
        },
      );
      return {
        status: "amount_mismatch",
        expected: primary.membership.group.contributionAmount.toString(),
        received: input.amount,
      } as const;
    }

    const { membership, round } = matching;
    const group = membership.group;

    // Step 5: upsert the contribution as confirmed+paid.
    // The DB trigger in our schema locks on transition to 'confirmed';
    // here we set both fields explicitly since the app may be running
    // against a schema without the trigger.
    // The Prisma schema doesn't declare a compound unique on (roundId,
    // contributorId), so use findFirst. In a concurrent environment pair this
    // with a row-level lock if double-confirm becomes an issue.
    const existing = await tx.contribution.findFirst({
      where: { roundId: round.id, contributorId: user.id },
    });

    let contribution;
    if (existing) {
      if (existing.status === "confirmed") {
        await audit(tx, user.id, `${actorTag}.duplicate`, "Contribution", existing.id, {
          transactionRef: input.transactionRef,
        });
        return { status: "already_confirmed", contributionId: existing.id } as const;
      }
      contribution = await tx.contribution.update({
        where: { id: existing.id },
        data: {
          status: "confirmed",
          amount: input.amount,
          currency: input.currency,
          paymentMethod,
          transactionRef: input.transactionRef,
          paidAt: input.receivedAt,
        },
      });
    } else {
      contribution = await tx.contribution.create({
        data: {
          roundId: round.id,
          contributorId: user.id,
          amount: input.amount,
          currency: input.currency,
          paymentMethod,
          transactionRef: input.transactionRef,
          status: "confirmed",
          paidAt: input.receivedAt,
        },
      });
    }

    await audit(tx, user.id, `${actorTag}.confirmed`, "Contribution", contribution.id, {
      groupId: group.id,
      memberId: membership.id,
      amount: input.amount,
      roundId: round.id,
      transactionRef: input.transactionRef,
    });

    // Transparency ledger — append one immutable row for this contribution.
    await recordLedgerEntry(
      {
        groupId: group.id,
        memberId: user.id,
        actionType: "contribution_received",
        amount: input.amount,
        currency: input.currency,
        roundNumber: round.roundNumber,
        mobileRef: input.transactionRef,
        metadata: { provider: input.provider, paymentMethod },
      },
      tx,
    );

    // Roll up totals on the round
    const confirmedSum = await tx.contribution.aggregate({
      where: { roundId: round.id, status: "confirmed" },
      _sum: { amount: true },
      _count: true,
    });
    await tx.susuRound.update({
      where: { id: round.id },
      data: { totalCollected: confirmedSum._sum.amount ?? 0 },
    });

    // Step 6: have all active members paid?
    const activeMemberCount = await tx.groupMember.count({
      where: { groupId: group.id, status: "active" },
    });
    const allPaid = confirmedSum._count >= activeMemberCount;

    return {
      status: "confirmed" as const,
      contributionId: contribution.id,
      allPaid,
      roundId: round.id,
      groupId: group.id,
      roundNumber: round.roundNumber,
    };
  });

  // Step 7: fire the payout engine after the transaction has committed.
  // Failures are caught so the webhook still acks the provider — the payout
  // engine has its own retry surface + audit trail.
  if (result.status === "confirmed" && result.allPaid) {
    try {
      const payoutResult = await runPayoutEngine({
        groupId: result.groupId,
        roundNumber: result.roundNumber,
      });
      await prisma.auditLog.create({
        data: {
          actorId: SYSTEM_ACTOR_ID,
          action: `${actorTag}.payout_triggered`,
          entityType: "SusuRound",
          entityId: result.roundId,
          metadata: {
            groupId: result.groupId,
            roundNumber: result.roundNumber,
            recipientId: payoutResult.recipientId,
            amount: payoutResult.amount,
            confirmationRef: payoutResult.confirmationRef,
            transactionRef: input.transactionRef,
          },
        },
      });
    } catch (err) {
      await prisma.auditLog.create({
        data: {
          actorId: SYSTEM_ACTOR_ID,
          action: `${actorTag}.payout_failed`,
          entityType: "SusuRound",
          entityId: result.roundId,
          metadata: {
            groupId: result.groupId,
            roundNumber: result.roundNumber,
            error: (err as Error).message,
            transactionRef: input.transactionRef,
          },
        },
      });
    }
  }

  if (result.status === "confirmed") {
    return {
      status: "confirmed",
      contributionId: result.contributionId,
      allPaid: result.allPaid,
    };
  }
  return result;
}
