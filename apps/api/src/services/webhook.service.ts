import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { runPayoutEngine } from "./payout.service.js";
import { disburseTo } from "./directTransfer.service.js";
import { recordLedgerEntry } from "./ledger.service.js";
import {
  hasValidAgreement,
  agreementLinkFor,
  CURRENT_AGREEMENT_VERSION,
} from "./agreement.service.js";
import { sendSMS, templates } from "./sms.service.js";

import type { Currency, GroupFrequency } from "@prisma/client";
import { enqueueScoreRecompute } from "../jobs/scoreRecompute.enqueue.js";

function frequencyToDays(frequency: GroupFrequency): number {
  switch (frequency) {
    case "weekly":   return 7;
    case "biweekly": return 14;
    case "monthly":  return 30;
  }
}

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
  | { status: "not_a_member" }
  | {
      status: "agreement_required";
      groupId: string;
      agreementVersion: string;
      agreementUrl: string;
    };

// Webhook pipeline uses null actor for events that occur before a user is
// resolved (unknown phone numbers) or for system-triggered cascade events.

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
        actorId: null,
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
    // Any settled status counts: once the round pays out the row is
    // 'paid_out', and a provider retry must not be credited to the next round.
    if (duplicate && ["confirmed", "cured", "paid_out"].includes(duplicate.status)) {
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
      // P2P transfer check — runs only when no group round matched.
      // Exact reference match first; phone + amount is the fallback for
      // payments the sender started from the operator menu.
      const pendingTransfer =
        (await tx.directTransfer.findFirst({
          where: { transactionRef: input.transactionRef, status: "pending" },
        })) ??
        (await tx.directTransfer.findFirst({
          where: {
            sender: { phoneNumber: input.senderPhone },
            amount: new Prisma.Decimal(input.amount),
            currency: input.currency as Currency,
            status: "pending",
          },
          orderBy: { createdAt: "asc" },
        }));

      if (pendingTransfer) {
        const claimed = await tx.directTransfer.updateMany({
          where: { id: pendingTransfer.id, status: "pending" },
          data: {
            status: "payment_received",
            transactionRef: input.transactionRef,
            providerStatus: "SUCCESSFUL",
          },
        });
        if (claimed.count === 0) {
          return { status: "already_confirmed", contributionId: pendingTransfer.id } as const;
        }
        // Fire-and-forget after transaction commits, same pattern as runPayoutEngine
        setImmediate(() => {
          disburseTo(pendingTransfer.id).catch((err) =>
            console.error("[webhook] DirectTransfer disburse failed", { id: pendingTransfer.id, err }),
          );
        });
        return { status: "confirmed", contributionId: pendingTransfer.id, allPaid: false } as const;
      }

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

    // GATE: the member must have a recorded agreement for this group before
    // any contribution of theirs can be confirmed. The DB trigger enforces
    // the same invariant — we check here first so we can (a) return a
    // structured response with the agreement URL and (b) avoid a pointless
    // transaction-aborting exception.
    const agreed = await hasValidAgreement(user.id, group.id);
    if (!agreed) {
      await audit(tx, user.id, `${actorTag}.agreement_required`, "SusuGroup", group.id, {
        roundId: round.id,
        transactionRef: input.transactionRef,
        amount: input.amount,
        agreementVersion: CURRENT_AGREEMENT_VERSION,
      });
      return {
        status: "agreement_required" as const,
        groupId: group.id,
        agreementVersion: CURRENT_AGREEMENT_VERSION,
        agreementUrl: agreementLinkFor(group.id),
      };
    }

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

    // Compute Circle Score lateness fields for this payment.
    if (!round.dueDate) throw new Error('Round is not yet open');
    const cadenceDays = frequencyToDays(group.frequency);
    const msLate = Math.max(0, input.receivedAt.getTime() - round.dueDate.getTime());
    const daysLate = msLate / (24 * 60 * 60 * 1000);
    const latenessRatio = daysLate / cadenceDays;

    let contribution;
    if (existing) {
      if (existing.status === "confirmed" || existing.status === "cured" || existing.status === "paid_out") {
        await audit(tx, user.id, `${actorTag}.duplicate`, "Contribution", existing.id, {
          transactionRef: input.transactionRef,
        });
        return { status: "already_confirmed", contributionId: existing.id } as const;
      }

      // If the contribution was previously missed, this is a cure: transition
      // to 'cured' and record how many hours it took.
      const wasMissed = existing.status === "missed";
      const cureTimeHours = wasMissed
        ? Math.round(msLate / (60 * 60 * 1000))
        : null;

      contribution = await tx.contribution.update({
        where: { id: existing.id },
        data: {
          status: wasMissed ? "cured" : "confirmed",
          amount: input.amount,
          currency: input.currency,
          paymentMethod,
          transactionRef: input.transactionRef,
          paidAt: input.receivedAt,
          latenessRatio,
          cureTimeHours,
          // A signed provider webhook is provider verification.
          providerStatus: "SUCCESSFUL",
          providerVerifiedAt: new Date(),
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
          latenessRatio,
          providerStatus: "SUCCESSFUL",
          providerVerifiedAt: new Date(),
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

    // Roll up totals on the round ('cured' = late but paid, counts as paid)
    const confirmedSum = await tx.contribution.aggregate({
      where: { roundId: round.id, status: { in: ["confirmed", "cured"] } },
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
          actorId: null,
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
          actorId: null,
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
    // Enqueue score recompute for the contributor (fire-and-forget).
    enqueueScoreRecompute(user.id, {
      priority: 5,
      reason: 'contribution_confirmed',
    }).catch(() => {});
    return {
      status: "confirmed",
      contributionId: result.contributionId,
      allPaid: result.allPaid,
    };
  }

  // Side-effect for unagreed members: SMS them the agreement link so they
  // can complete the flow and retry the payment.
  if (result.status === "agreement_required") {
    try {
      const group = await prisma.susuGroup.findUnique({
        where: { id: result.groupId },
        select: { name: true },
      });
      await sendSMS(
        input.senderPhone,
        templates.agreementRequired(
          user.displayName,
          group?.name ?? "your Circle",
          result.agreementUrl,
        ),
      );
    } catch (err) {
      // Don't fail the webhook response on an SMS error — the HTTP body
      // already carries the URL and the provider will surface it.
      console.error("[webhook] Failed to send agreement SMS:", (err as Error).message);
    }
  }

  return result;
}
