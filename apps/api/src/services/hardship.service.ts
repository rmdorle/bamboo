import { prisma } from "../lib/prisma.js";

export type HardshipCategory =
  | "medical"
  | "family_emergency"
  | "school_fees"
  | "business_loss"
  | "other";

export interface HardshipRequestInput {
  userId: string;
  groupId?: string | null;
  category: HardshipCategory;
  reason: string;
}

/**
 * File a hardship request. THIS TAKES NO FINANCIAL ACTION.
 * It writes a row to hardship_requests plus an audit log entry and returns.
 * Admins review out-of-band; there is no mechanism in this codebase that
 * converts a hardship_request into a disbursement or a contribution reversal.
 */
export async function fileHardshipRequest(input: HardshipRequestInput) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.hardshipRequest.create({
      data: {
        userId: input.userId,
        groupId: input.groupId ?? null,
        category: input.category,
        reason: input.reason,
        status: "open",
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: input.userId,
        action: "hardship.filed",
        entityType: "HardshipRequest",
        entityId: request.id,
        metadata: {
          category: input.category,
          groupId: input.groupId ?? null,
          // The reason is intentionally NOT copied into the audit metadata
          // so the canonical source remains hardship_requests.reason.
        },
      },
    });

    return request;
  });
}

export async function listHardshipRequestsForUser(userId: string) {
  return prisma.hardshipRequest.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}
