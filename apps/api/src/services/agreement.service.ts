import { prisma } from "../lib/prisma.js";

/**
 * Current terms version. Bump this when the T&Cs change — existing members
 * will be treated as unagreed against the new version and must re-accept.
 */
export const CURRENT_AGREEMENT_VERSION = "2026-04-15.v1";

export interface AgreementInput {
  userId: string;
  groupId: string;
  ackNonRefundable: boolean;
  ackNoWithdrawal: boolean;
  ackPayoutOnTurn: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
  agreementVersion?: string;
}

export class AgreementError extends Error {
  constructor(
    message: string,
    public code: "incomplete_acks" | "not_a_member" | "group_not_found",
  ) {
    super(message);
    this.name = "AgreementError";
  }
}

/**
 * Returns the agreement row for (user, group) at the current version, or null.
 * Used by the webhook pipeline to gate every first contribution.
 */
export async function getMemberAgreement(
  userId: string,
  groupId: string,
  version: string = CURRENT_AGREEMENT_VERSION,
) {
  return prisma.memberAgreement.findUnique({
    where: {
      memberId_groupId_agreementVersion: {
        memberId: userId,
        groupId,
        agreementVersion: version,
      },
    },
  });
}

export async function hasValidAgreement(
  userId: string,
  groupId: string,
): Promise<boolean> {
  const row = await getMemberAgreement(userId, groupId);
  return !!row;
}

/**
 * Records an agreement. All three checkboxes must be TRUE; the DB has a CHECK
 * constraint enforcing it, and this function rejects early with a typed error
 * so the HTTP layer can return 400 without a round trip.
 */
export async function recordAgreement(input: AgreementInput) {
  if (!input.ackNonRefundable || !input.ackNoWithdrawal || !input.ackPayoutOnTurn) {
    throw new AgreementError(
      "All three acknowledgements must be checked",
      "incomplete_acks",
    );
  }

  const group = await prisma.susuGroup.findUnique({ where: { id: input.groupId } });
  if (!group) {
    throw new AgreementError("Group not found", "group_not_found");
  }

  // Must be a member (or admin) of the group to agree.
  const isAdmin = group.adminId === input.userId;
  if (!isAdmin) {
    const membership = await prisma.groupMember.findFirst({
      where: { groupId: input.groupId, userId: input.userId },
    });
    if (!membership) {
      throw new AgreementError("You are not a member of this group", "not_a_member");
    }
  }

  const version = input.agreementVersion ?? CURRENT_AGREEMENT_VERSION;

  return prisma.memberAgreement.upsert({
    where: {
      memberId_groupId_agreementVersion: {
        memberId: input.userId,
        groupId: input.groupId,
        agreementVersion: version,
      },
    },
    create: {
      memberId: input.userId,
      groupId: input.groupId,
      agreementVersion: version,
      ackNonRefundable: input.ackNonRefundable,
      ackNoWithdrawal: input.ackNoWithdrawal,
      ackPayoutOnTurn: input.ackPayoutOnTurn,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
    // If a row exists for this version we leave agreedAt and metadata intact —
    // the agreement was already recorded.
    update: {},
  });
}

/**
 * Build the public URL the webhook handler returns when rejecting a payment
 * from an unagreed member. The mobile app deep-links to the same path.
 */
export function agreementLinkFor(groupId: string): string {
  const base = process.env.APP_PUBLIC_URL ?? "https://bamboo.app";
  return `${base}/groups/${groupId}/agreement`;
}

/**
 * The exact copy the UI must render next to each checkbox. Exported so the
 * front end, mobile app, and any export tooling stay in sync.
 */
export const AGREEMENT_CLAUSES = {
  version: CURRENT_AGREEMENT_VERSION,
  clauses: [
    {
      key: "ackNonRefundable",
      text: "Contributions are non-refundable once confirmed.",
    },
    {
      key: "ackNoWithdrawal",
      text: "No withdrawal can be made after payment.",
    },
    {
      key: "ackPayoutOnTurn",
      text: "Payout is received only when my round arrives.",
    },
  ],
} as const;
