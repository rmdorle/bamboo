import { prisma } from "../lib/prisma.js";
import type { Contribution, PaymentMethod, Prisma } from "@prisma/client";
import {
  orangeMoneyInitiate,
  orangeMoneyStatus,
} from "./mocks/orangeMoney.mock.js";
import { lonestarInitiate, lonestarStatus } from "./mocks/lonestar.mock.js";
import { fireConfirmedSideEffects } from "./contribution.service.js";

export type PaymentProvider = "orange" | "lonestar";

export interface ProviderUnavailableError extends Error {
  statusCode: 503;
  provider: PaymentProvider;
}

export class ProviderUnavailable extends Error implements ProviderUnavailableError {
  statusCode = 503 as const;
  constructor(public provider: PaymentProvider, message: string) {
    super(message);
    this.name = "ProviderUnavailable";
  }
}

async function writeAudit(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  await tx.auditLog.create({
    data: { actorId, action, entityType, entityId, metadata },
  });
}

interface InitiateContext {
  contributorId: string;
  roundId: string;
  amount: number;
}

async function loadContextOrThrow(ctx: InitiateContext) {
  const round = await prisma.susuRound.findUnique({
    where: { id: ctx.roundId },
    include: {
      group: { select: { id: true, currency: true, contributionAmount: true, status: true } },
    },
  });
  if (!round) throw new Error("Round not found");
  if (round.status === "completed") throw new Error("Round is already completed");
  if (round.group.status !== "active") throw new Error("Group is not active");

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId: round.group.id, userId: ctx.contributorId },
    },
  });
  if (!membership || membership.status !== "active") {
    throw new Error("Contributor is not an active member of this group");
  }

  const contributor = await prisma.user.findUnique({
    where: { id: ctx.contributorId },
  });
  if (!contributor) throw new Error("Contributor not found");

  return { round, contributor, group: round.group };
}

async function recordConfirmed(
  ctx: InitiateContext,
  method: PaymentMethod,
  transactionRef: string,
  providerMessage: string | undefined,
  currency: "USD" | "LRD",
): Promise<Contribution> {
  return prisma.$transaction(async (tx) => {
    const contribution = await tx.contribution.create({
      data: {
        roundId: ctx.roundId,
        contributorId: ctx.contributorId,
        amount: ctx.amount,
        currency,
        paymentMethod: method,
        transactionRef,
        status: "confirmed",
        paidAt: new Date(),
      },
    });

    await tx.susuRound.update({
      where: { id: ctx.roundId },
      data: { totalCollected: { increment: contribution.amount } },
    });

    await writeAudit(tx, ctx.contributorId, "payment.provider_confirmed", "Contribution", contribution.id, {
      provider: method,
      transactionRef,
      providerMessage: providerMessage ?? null,
    });

    return contribution;
  });
}

/**
 * A provider rejection doesn't move money, so we never persist a Contribution
 * in a "failed" state — there is no such state in the enum. The failure is
 * recorded in audit_logs so history is preserved, and the caller signals the
 * transient outcome to the client via the HTTP response body.
 */
async function recordFailed(
  ctx: InitiateContext,
  method: PaymentMethod,
  transactionRef: string | null,
  providerMessage: string | undefined,
  _currency: "USD" | "LRD",
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId: ctx.contributorId,
      action: "payment.provider_failed",
      entityType: "PaymentAttempt",
      entityId: transactionRef ?? `${ctx.roundId}:${ctx.contributorId}`,
      metadata: {
        roundId: ctx.roundId,
        amount: ctx.amount,
        provider: method,
        transactionRef,
        providerMessage: providerMessage ?? null,
      },
    },
  });
}

async function recordPending(
  ctx: InitiateContext,
  method: PaymentMethod,
  transactionRef: string,
  providerMessage: string | undefined,
  currency: "USD" | "LRD",
): Promise<Contribution> {
  return prisma.$transaction(async (tx) => {
    const contribution = await tx.contribution.create({
      data: {
        roundId: ctx.roundId,
        contributorId: ctx.contributorId,
        amount: ctx.amount,
        currency,
        paymentMethod: method,
        transactionRef,
        status: "pending",
      },
    });

    await writeAudit(tx, ctx.contributorId, "payment.provider_initiated", "Contribution", contribution.id, {
      provider: method,
      transactionRef,
      providerMessage: providerMessage ?? null,
    });

    return contribution;
  });
}

export async function initiateOrangeMoney(ctx: InitiateContext) {
  const { round, contributor, group } = await loadContextOrThrow(ctx);

  let response;
  try {
    response = await orangeMoneyInitiate({
      phoneNumber: contributor.orangeMoneyNumber ?? contributor.phoneNumber,
      amount: ctx.amount,
      currency: group.currency,
      externalRef: `round:${round.id}:user:${contributor.id}:${Date.now()}`,
    });
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    if (e.statusCode === 503) {
      throw new ProviderUnavailable("orange", e.message);
    }
    await recordFailed(ctx, "orange", null, e.message, group.currency);
    return { contribution: null, transactionRef: null, status: "failed" as const };
  }

  if (response.status === "confirmed") {
    const contribution = await recordConfirmed(
      ctx,
      "orange",
      response.transactionRef,
      response.providerMessage,
      group.currency,
    );
    void fireConfirmedSideEffects(contribution.id);
    return { contribution, transactionRef: response.transactionRef, status: contribution.status };
  }

  if (response.status === "failed") {
    await recordFailed(
      ctx,
      "orange",
      response.transactionRef,
      response.providerMessage,
      group.currency,
    );
    return { contribution: null, transactionRef: response.transactionRef, status: "failed" as const };
  }

  const contribution = await recordPending(
    ctx,
    "orange",
    response.transactionRef,
    response.providerMessage,
    group.currency,
  );
  return { contribution, transactionRef: response.transactionRef, status: contribution.status };
}

export async function initiateLonestar(ctx: InitiateContext) {
  const { round, contributor, group } = await loadContextOrThrow(ctx);

  let response;
  try {
    response = await lonestarInitiate({
      phoneNumber: contributor.lonestarNumber ?? contributor.phoneNumber,
      amount: ctx.amount,
      currency: group.currency,
      externalRef: `round:${round.id}:user:${contributor.id}:${Date.now()}`,
    });
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    if (e.statusCode === 503) {
      throw new ProviderUnavailable("lonestar", e.message);
    }
    await recordFailed(ctx, "lonestar", null, e.message, group.currency);
    return { contribution: null, transactionRef: null, status: "failed" as const };
  }

  if (response.status === "confirmed") {
    const contribution = await recordConfirmed(
      ctx,
      "lonestar",
      response.transactionRef,
      response.providerMessage,
      group.currency,
    );
    void fireConfirmedSideEffects(contribution.id);
    return { contribution, transactionRef: response.transactionRef, status: contribution.status };
  }

  if (response.status === "failed") {
    await recordFailed(
      ctx,
      "lonestar",
      response.transactionRef,
      response.providerMessage,
      group.currency,
    );
    return { contribution: null, transactionRef: response.transactionRef, status: "failed" as const };
  }

  const contribution = await recordPending(
    ctx,
    "lonestar",
    response.transactionRef,
    response.providerMessage,
    group.currency,
  );
  return { contribution, transactionRef: response.transactionRef, status: contribution.status };
}

export async function pollPaymentStatus(
  transactionRef: string,
  provider: PaymentProvider,
  actorId: string,
) {
  const providerResponse =
    provider === "orange"
      ? await orangeMoneyStatus(transactionRef)
      : await lonestarStatus(transactionRef);

  // Find the contribution we wrote on initiate.
  const existing = await prisma.contribution.findFirst({
    where: { transactionRef, paymentMethod: provider },
    include: { round: true },
  });

  if (!existing) {
    // We don't know about this transaction — just relay provider status.
    return {
      transactionRef,
      provider,
      status: providerResponse.status,
      providerMessage: providerResponse.providerMessage,
      contribution: null,
    };
  }

  // Provider says confirmed, we still have pending — promote it.
  if (providerResponse.status === "confirmed" && existing.status === "pending") {
    const updated = await prisma.$transaction(async (tx) => {
      const contribution = await tx.contribution.update({
        where: { id: existing.id },
        data: { status: "confirmed", paidAt: new Date() },
      });
      await tx.susuRound.update({
        where: { id: existing.roundId },
        data: { totalCollected: { increment: contribution.amount } },
      });
      await writeAudit(tx, actorId, "payment.provider_confirmed", "Contribution", contribution.id, {
        provider,
        transactionRef,
        providerMessage: providerResponse.providerMessage ?? null,
        via: "poll",
      });
      return contribution;
    });
    void fireConfirmedSideEffects(updated.id);
    return {
      transactionRef,
      provider,
      status: updated.status,
      providerMessage: providerResponse.providerMessage,
      contribution: updated,
    };
  }

  // Provider says failed. The enum has no 'failed' state: the contribution row
  // stays pending (the user can retry) and we record the failure in the audit
  // log only. The HTTP response surfaces the transient 'failed' hint.
  if (providerResponse.status === "failed" && existing.status === "pending") {
    await prisma.auditLog.create({
      data: {
        actorId,
        action: "payment.provider_failed",
        entityType: "Contribution",
        entityId: existing.id,
        metadata: {
          provider,
          transactionRef,
          providerMessage: providerResponse.providerMessage ?? null,
          via: "poll",
        },
      },
    });
    return {
      transactionRef,
      provider,
      status: "failed" as const,
      providerMessage: providerResponse.providerMessage,
      contribution: existing,
    };
  }

  return {
    transactionRef,
    provider,
    status: existing.status,
    providerMessage: providerResponse.providerMessage,
    contribution: existing,
  };
}
