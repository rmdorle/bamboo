import { prisma } from "../lib/prisma.js";
import {
  checkDisbursement,
  DisbursementRejected,
  initiateDisbursement,
  isDisbursementAvailable,
  mustRotateReferenceOnResend,
  newDisbursementReference,
  prepareDisbursement,
  type DisbursementProvider,
} from "./disbursement.service.js";
import {
  checkCollection,
  CollectionRejected,
  CollectionUncertain,
  isCollectionAvailable,
  operatorOf,
  prepareCollection,
  startCollection,
} from "./collectionProvider.service.js";
import { railOf } from "../lib/paymentConfig.js";
import { sendSMS } from "./sms.service.js";
import type { Currency, MobileMoneyProvider } from "@prisma/client";

/** Same policy as payouts: re-send a reference the provider never saw this many times. */
const MAX_DISBURSE_ATTEMPTS = 5;
/** A collection reference the provider still doesn't know after this long is dead. */
const NOT_FOUND_GRACE_MS = 10 * 60 * 1000;

export interface RecipientPublicProfile {
  id: string;
  displayName: string | null;
  phoneNumber: string;
  tier: string;
  mobileMoneyProvider: MobileMoneyProvider;
  hasOrange: boolean;
  hasLonestar: boolean;
}

export async function lookupRecipient(phone: string): Promise<RecipientPublicProfile> {
  const user = await prisma.user.findUnique({
    where: { phoneNumber: phone },
    select: {
      id: true,
      displayName: true,
      phoneNumber: true,
      tier: true,
      mobileMoneyProvider: true,
      orangeMoneyNumber: true,
      lonestarNumber: true,
      suspendedAt: true,
    },
  });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  if (user.suspendedAt) throw Object.assign(new Error("This account is not available"), { statusCode: 403 });
  return {
    id: user.id,
    displayName: user.displayName,
    phoneNumber: user.phoneNumber,
    tier: user.tier,
    mobileMoneyProvider: user.mobileMoneyProvider,
    hasOrange: !!user.orangeMoneyNumber,
    hasLonestar: !!user.lonestarNumber,
  };
}

function disbursementProviderFor(method: MobileMoneyProvider | null): DisbursementProvider {
  return method === "lonestar" ? "mtn" : "orange";
}

export async function initiateTransfer(input: {
  senderId: string;
  recipientPhone: string;
  amount: number;
  currency: "USD" | "LRD";
  paymentMethod: "orange" | "lonestar";
  note?: string;
}): Promise<{ transferId: string; status: string; paymentInstructions: string; paymentUrl?: string }> {
  const sender = await prisma.user.findUnique({ where: { id: input.senderId } });
  if (!sender) throw Object.assign(new Error("Sender not found"), { statusCode: 404 });

  const recipient = await prisma.user.findUnique({ where: { phoneNumber: input.recipientPhone } });
  if (!recipient) throw Object.assign(new Error("Recipient not found"), { statusCode: 404 });

  if (sender.id === recipient.id) {
    throw Object.assign(new Error("Cannot send to yourself"), { statusCode: 400 });
  }
  const minAmount = input.currency === "USD" ? 0.5 : 5;
  if (input.amount < minAmount) {
    throw Object.assign(
      new Error(`Minimum transfer is ${input.currency === "USD" ? "$0.50" : "L$5"}`),
      { statusCode: 400 }
    );
  }

  // Verify recipient has a number for the chosen provider
  if (input.paymentMethod === "orange" && !recipient.orangeMoneyNumber) {
    throw Object.assign(new Error("Recipient has no Orange Money number registered"), { statusCode: 400 });
  }
  if (input.paymentMethod === "lonestar" && !recipient.lonestarNumber) {
    throw Object.assign(new Error("Recipient has no Lonestar number registered"), { statusCode: 400 });
  }

  // Both legs must be possible before we take the sender's money.
  if (
    !isCollectionAvailable(input.paymentMethod) ||
    !isDisbursementAvailable(disbursementProviderFor(input.paymentMethod))
  ) {
    throw Object.assign(
      new Error(`${input.paymentMethod === "orange" ? "Orange Money" : "MTN Mobile Money"} transfers are not available yet`),
      { statusCode: 503 },
    );
  }

  // Persist our provider reference before calling the provider.
  const { rail, referenceId } = prepareCollection(input.paymentMethod);
  const transfer = await prisma.directTransfer.create({
    data: {
      senderId: sender.id,
      recipientId: recipient.id,
      amount: input.amount,
      currency: input.currency as Currency,
      note: input.note ?? null,
      status: "pending",
      paymentMethod: input.paymentMethod as MobileMoneyProvider,
      transactionRef: referenceId,
      collectionRail: rail,
      providerStatus: "INITIATING",
    },
  });

  let paymentUrl: string | undefined;
  try {
    const started = await startCollection({
      method: input.paymentMethod,
      rail,
      referenceId,
      msisdn:
        input.paymentMethod === "orange"
          ? sender.orangeMoneyNumber ?? sender.phoneNumber
          : sender.lonestarNumber ?? sender.phoneNumber,
      amount: input.amount,
      currency: input.currency,
      payerMessage: "Bamboo transfer",
    });
    await prisma.directTransfer.update({
      where: { id: transfer.id },
      data: { transactionRef: started.transactionRef, providerStatus: "PENDING" },
    });
    paymentUrl = started.paymentUrl;
  } catch (err) {
    if (!(err instanceof CollectionUncertain)) {
      await prisma.directTransfer.update({
        where: { id: transfer.id },
        data: { status: "cancelled", providerStatus: "FAILED", failureReason: (err as Error).message },
      });
      if (err instanceof CollectionRejected) {
        throw Object.assign(new Error(err.message), { statusCode: err.statusCode });
      }
      throw err;
    }
    // Uncertain: the request may be on the sender's phone. Stay pending; the
    // reconciler resolves it by reference.
  }

  const provider = input.paymentMethod === "orange" ? "Orange Money" : "MTN Mobile Money";
  const paymentInstructions = `A payment request has been sent to your phone via ${provider}. Enter your PIN to confirm the payment of ${input.currency} ${input.amount}.`;

  return { transferId: transfer.id, status: "pending", paymentInstructions, paymentUrl };
}

/**
 * Collection leg: has the sender's payment landed? Moves pending →
 * payment_received and starts the payout leg, or cancels on failure.
 */
export async function reconcileTransferCollection(transferId: string): Promise<void> {
  const t = await prisma.directTransfer.findUnique({ where: { id: transferId } });
  if (!t || t.status !== "pending" || !t.transactionRef || !t.paymentMethod) return;
  if (t.paymentMethod !== "orange" && t.paymentMethod !== "lonestar") return;

  const check = await checkCollection(
    t.paymentMethod,
    t.transactionRef,
    railOf(t.collectionRail, operatorOf(t.paymentMethod)),
    { createdAt: t.createdAt },
  );
  const ageMs = Date.now() - t.createdAt.getTime();

  if (
    check.status === "succeeded" &&
    ((check.amountMinor !== undefined && check.amountMinor !== Math.round(Number(t.amount) * 100)) ||
      (check.currency !== undefined && check.currency !== t.currency))
  ) {
    // Collected a different amount than the sender asked to send: don't pay
    // anything out automatically.
    await prisma.directTransfer.updateMany({
      where: { id: t.id, status: "pending", transactionRef: t.transactionRef },
      data: { status: "failed", providerStatus: "AMOUNT_MISMATCH", failureReason: "collected amount differs from transfer amount" },
    });
    console.error(`[transfer] ALERT: amount mismatch on transfer ${t.id}; collected funds need manual handling`);
    return;
  }

  if (check.status === "succeeded") {
    const { count } = await prisma.directTransfer.updateMany({
      where: { id: t.id, status: "pending", transactionRef: t.transactionRef },
      data: { status: "payment_received", providerStatus: "SUCCESSFUL" },
    });
    if (count > 0) await disburseTo(t.id);
    return;
  }
  if (check.status === "failed" || (check.status === "not_found" && ageMs > NOT_FOUND_GRACE_MS)) {
    await prisma.directTransfer.updateMany({
      where: { id: t.id, status: "pending", transactionRef: t.transactionRef },
      data: { status: "cancelled", providerStatus: "FAILED", failureReason: check.reason ?? check.status },
    });
    return;
  }
  await prisma.directTransfer.updateMany({
    where: { id: t.id, status: "pending" },
    data: { providerStatus: "PENDING" },
  });
}

/**
 * Payout leg. Claims the transfer (payment_received → disbursing) so the
 * webhook and the reconciler can't both send it, writes the provider
 * reference, then dispatches. The outcome is settled by reconcileTransferDisbursement.
 */
export async function disburseTo(transferId: string): Promise<void> {
  const t = await prisma.directTransfer.findUnique({ where: { id: transferId }, select: { paymentMethod: true } });
  if (!t) return;
  let prepared: ReturnType<typeof prepareDisbursement>;
  try {
    prepared = prepareDisbursement(disbursementProviderFor(t.paymentMethod));
  } catch (err) {
    // No payout rail right now: stays payment_received; the reconciler retries.
    console.error(`[transfer] Payout leg for ${transferId} waiting: ${(err as Error).message}`);
    return;
  }
  const { count } = await prisma.directTransfer.updateMany({
    where: { id: transferId, status: "payment_received" },
    data: {
      status: "disbursing",
      disbursementRef: prepared.referenceId,
      disbursementRail: prepared.rail,
      disbursementRequestedAt: null,
      disbursementAttempts: 0,
    },
  });
  if (count === 0) return;
  await dispatchTransfer(transferId);
}

async function dispatchTransfer(transferId: string): Promise<void> {
  const transfer = await prisma.directTransfer.findUnique({
    where: { id: transferId },
    include: { recipient: true },
  });
  if (!transfer || transfer.status !== "disbursing" || !transfer.disbursementRef) return;

  const recipientNumber =
    transfer.paymentMethod === "orange"
      ? transfer.recipient.orangeMoneyNumber
      : transfer.recipient.lonestarNumber;
  if (!recipientNumber) {
    await failTransfer(transfer.id, "Recipient mobile money number not found");
    return;
  }

  await prisma.directTransfer.update({
    where: { id: transfer.id },
    data: {
      disbursementAttempts: { increment: 1 },
      disbursementRequestedAt: transfer.disbursementRequestedAt ?? new Date(),
    },
  });

  const provider = disbursementProviderFor(transfer.paymentMethod);
  try {
    const result = await initiateDisbursement({
      provider,
      rail: railOf(transfer.disbursementRail, provider),
      recipientMsisdn: recipientNumber,
      amount: Number(transfer.amount),
      currency: transfer.currency as "USD" | "LRD",
      referenceId: transfer.disbursementRef,
    });
    if (result.status === "succeeded") {
      await completeTransfer(transfer.id);
      return;
    }
    await reconcileTransferDisbursement(transfer.id);
  } catch (err) {
    if (err instanceof DisbursementRejected) {
      await failTransfer(transfer.id, err.message);
      return;
    }
    // Unknown outcome: stays disbursing; the reconciler looks it up.
    console.error(`[transfer] Disbursement deferred for ${transfer.id}: ${(err as Error).message}`);
  }
}

/** Payout leg: settle a disbursing transfer from the provider's status. */
export async function reconcileTransferDisbursement(transferId: string): Promise<void> {
  const t = await prisma.directTransfer.findUnique({ where: { id: transferId } });
  if (!t || t.status !== "disbursing" || !t.disbursementRef) return;

  const provider = disbursementProviderFor(t.paymentMethod);
  const rail = railOf(t.disbursementRail, provider);
  const check = await checkDisbursement(provider, t.disbursementRef, rail, {
    createdAt: t.disbursementRequestedAt ?? t.updatedAt,
  });
  switch (check.status) {
    case "succeeded":
      await completeTransfer(t.id);
      return;
    case "failed":
      await failTransfer(t.id, check.reason ?? "provider reported FAILED");
      return;
    case "not_found":
      if (t.disbursementAttempts >= MAX_DISBURSE_ATTEMPTS) {
        await failTransfer(t.id, `provider never received the transfer after ${t.disbursementAttempts} attempts`);
        return;
      }
      if (mustRotateReferenceOnResend(rail)) {
        await prisma.directTransfer.updateMany({
          where: { id: t.id, status: "disbursing", disbursementRef: t.disbursementRef },
          data: { disbursementRef: newDisbursementReference(rail), disbursementRequestedAt: null },
        });
      }
      await dispatchTransfer(t.id);
      return;
    case "pending":
      return;
  }
}

async function completeTransfer(transferId: string): Promise<void> {
  const { count } = await prisma.directTransfer.updateMany({
    where: { id: transferId, status: "disbursing" },
    data: { status: "completed", disbursedAt: new Date() },
  });
  if (count === 0) return;

  const transfer = await prisma.directTransfer.findUniqueOrThrow({
    where: { id: transferId },
    include: { sender: true, recipient: true },
  });
  const senderName = transfer.sender.displayName ?? "Someone";
  const recipientName = transfer.recipient.displayName ?? "your contact";
  const amtStr = `${transfer.currency} ${Number(transfer.amount).toLocaleString()}`;

  await Promise.allSettled([
    sendSMS(transfer.sender.phoneNumber, `Your transfer of ${amtStr} to ${recipientName} was sent successfully.`),
    sendSMS(transfer.recipient.phoneNumber, `${senderName} sent you ${amtStr} via Bamboo.`),
  ]);
}

/** The sender has paid but the recipient was not credited: this needs a person. */
async function failTransfer(transferId: string, reason: string): Promise<void> {
  const { count } = await prisma.directTransfer.updateMany({
    where: { id: transferId, status: { in: ["payment_received", "disbursing"] } },
    data: { status: "failed", failureReason: reason },
  });
  if (count === 0) return;
  await prisma.auditLog.create({
    data: {
      actorId: null,
      action: "transfer.disbursement_failed",
      entityType: "DirectTransfer",
      entityId: transferId,
      metadata: { reason },
    },
  });
  console.error(
    `[transfer] ALERT: transfer ${transferId} collected from the sender but payout FAILED: ${reason}. Refund or re-send manually.`,
  );
}

export async function getTransferHistory(userId: string) {
  return prisma.directTransfer.findMany({
    where: { OR: [{ senderId: userId }, { recipientId: userId }] },
    include: {
      sender: { select: { id: true, displayName: true, phoneNumber: true } },
      recipient: { select: { id: true, displayName: true, phoneNumber: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}
