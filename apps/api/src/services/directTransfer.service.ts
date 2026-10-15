import { prisma } from "../lib/prisma.js";
import { initiateDisbursement } from "./disbursement.service.js";
import { orangeMoneyInitiate } from "./mocks/orangeMoney.mock.js";
import { lonestarInitiate } from "./mocks/lonestar.mock.js";
import { sendSMS } from "./sms.service.js";
import type { Currency, MobileMoneyProvider } from "@prisma/client";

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

export async function initiateTransfer(input: {
  senderId: string;
  recipientPhone: string;
  amount: number;
  currency: "USD" | "LRD";
  paymentMethod: "orange" | "lonestar";
  note?: string;
}): Promise<{ transferId: string; status: string; paymentInstructions: string }> {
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

  const transfer = await prisma.directTransfer.create({
    data: {
      senderId: sender.id,
      recipientId: recipient.id,
      amount: input.amount,
      currency: input.currency as Currency,
      note: input.note ?? null,
      status: "pending",
      paymentMethod: input.paymentMethod as MobileMoneyProvider,
    },
  });

  const externalRef = `dt-${transfer.id}`;

  try {
    if (input.paymentMethod === "orange") {
      await orangeMoneyInitiate({
        phoneNumber: sender.phoneNumber,
        amount: input.amount,
        currency: input.currency,
        externalRef,
      });
    } else {
      await lonestarInitiate({
        phoneNumber: sender.phoneNumber,
        amount: input.amount,
        currency: input.currency,
        externalRef,
      });
    }
  } catch (err) {
    await prisma.directTransfer.update({
      where: { id: transfer.id },
      data: { status: "cancelled" },
    });
    throw err;
  }

  const provider = input.paymentMethod === "orange" ? "Orange Money" : "Lonestar MTN";
  const paymentInstructions = `A USSD push has been sent to your phone via ${provider}. Enter your PIN to confirm the payment of ${input.currency} ${input.amount}.`;

  return { transferId: transfer.id, status: "pending", paymentInstructions };
}

export async function disburseTo(transferId: string): Promise<void> {
  const transfer = await prisma.directTransfer.findUnique({
    where: { id: transferId },
    include: { sender: true, recipient: true },
  });
  if (!transfer) throw new Error(`DirectTransfer ${transferId} not found`);

  await prisma.directTransfer.update({
    where: { id: transferId },
    data: { status: "disbursing" },
  });

  const recipientNumber =
    transfer.paymentMethod === "orange"
      ? transfer.recipient.orangeMoneyNumber
      : transfer.recipient.lonestarNumber;

  if (!recipientNumber) {
    await prisma.directTransfer.update({
      where: { id: transferId },
      data: { status: "failed" },
    });
    throw new Error("Recipient mobile money number not found");
  }

  const disbursementProvider = transfer.paymentMethod === "lonestar" ? "mtn" : "orange";

  try {
    await initiateDisbursement({
      provider: disbursementProvider,
      recipientMsisdn: recipientNumber,
      amount: Number(transfer.amount),
      currency: transfer.currency as "USD" | "LRD",
      externalRef: `dt-disb-${transfer.id}`,
    });

    await prisma.directTransfer.update({
      where: { id: transferId },
      data: { status: "completed", disbursedAt: new Date() },
    });

    const senderName = transfer.sender.displayName ?? "Someone";
    const recipientName = transfer.recipient.displayName ?? "your contact";
    const amtStr = `${transfer.currency} ${Number(transfer.amount).toLocaleString()}`;

    await Promise.allSettled([
      sendSMS(transfer.sender.phoneNumber, `Your transfer of ${amtStr} to ${recipientName} was sent successfully.`),
      sendSMS(transfer.recipient.phoneNumber, `${senderName} sent you ${amtStr} via Bamboo.`),
    ]);
  } catch (err) {
    await prisma.directTransfer.update({
      where: { id: transferId },
      data: { status: "failed" },
    });
    throw err;
  }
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
