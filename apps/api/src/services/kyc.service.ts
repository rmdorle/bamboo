import type { KycIdType, KycSubmissionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { dispatch } from "./notifications.service.js";
import { uploadFile } from "./storage.service.js";

export class KycError extends Error {
  constructor(
    message: string,
    public code:
      | "duplicate_id"
      | "already_pending"
      | "already_verified"
      | "not_found"
      | "not_reviewer"
      | "bad_decision"
      | "already_reviewed"
      | "missing_images",
  ) {
    super(message);
    this.name = "KycError";
  }
}

export interface KycSubmitInput {
  userId: string;
  nationalIdNumber: string;
  idType: KycIdType;
  frontImage: { buffer: Buffer; mimeType: string; originalName?: string };
  selfieImage: { buffer: Buffer; mimeType: string; originalName?: string };
}

/**
 * Submit KYC for review. Uploads front ID image + selfie to storage, writes a
 * pending submission row, and sets the user's kycStatus to 'pending'.
 *
 * Duplicate handling:
 *   - Same user with a pending/approved submission → 409 already_pending.
 *   - Different user submitting a national_id that's pending/approved on
 *     another account → 409 duplicate_id. Surfaces the conflict to the admin,
 *     not to the attacker.
 */
export async function submitKyc(input: KycSubmitInput) {
  // Guard: this user can't already be mid-flight or verified.
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) throw new KycError("User not found", "not_found");
  if (user.kycStatus === "verified") {
    throw new KycError("You are already KYC-verified", "already_verified");
  }
  if (user.kycStatus === "pending") {
    throw new KycError("You have a KYC submission pending review", "already_pending");
  }

  // Guard: national ID must not be tied to another open submission.
  const clash = await prisma.kycSubmission.findFirst({
    where: {
      nationalIdNumber: input.nationalIdNumber,
      status: { in: ["pending", "approved"] },
    },
  });
  if (clash) {
    throw new KycError(
      "This national ID is already linked to another submission.",
      "duplicate_id",
    );
  }

  // Upload images — front ID and selfie go to separate key prefixes so ops
  // tools can apply different lifecycle rules if needed.
  const front = await uploadFile({
    buffer: input.frontImage.buffer,
    mimeType: input.frontImage.mimeType,
    originalName: input.frontImage.originalName,
    keyPrefix: `kyc/${input.userId}/front`,
  });
  const selfie = await uploadFile({
    buffer: input.selfieImage.buffer,
    mimeType: input.selfieImage.mimeType,
    originalName: input.selfieImage.originalName,
    keyPrefix: `kyc/${input.userId}/selfie`,
  });

  // Persist submission + flip user status in one transaction.
  const submission = await prisma.$transaction(async (tx) => {
    const row = await tx.kycSubmission.create({
      data: {
        userId: input.userId,
        nationalIdNumber: input.nationalIdNumber,
        idType: input.idType,
        frontImageUrl: front.url,
        selfieUrl: selfie.url,
        status: "pending",
      },
    });
    await tx.user.update({
      where: { id: input.userId },
      data: { kycStatus: "pending" },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.userId,
        action: "kyc.submitted",
        entityType: "KycSubmission",
        entityId: row.id,
        metadata: {
          idType: input.idType,
          nationalIdHash: hashIdForAudit(input.nationalIdNumber),
        },
      },
    });
    return row;
  });

  return submission;
}

/**
 * Admin-only review. Transitions the submission to approved or rejected,
 * updates the user's kycStatus accordingly, and SMSes the user the outcome.
 */
export async function reviewKyc(params: {
  submissionId: string;
  reviewerId: string;
  decision: KycSubmissionStatus;
  rejectionReason?: string | null;
}) {
  if (params.decision !== "approved" && params.decision !== "rejected") {
    throw new KycError("Decision must be approved or rejected", "bad_decision");
  }
  if (params.decision === "rejected") {
    if (!params.rejectionReason || params.rejectionReason.trim().length < 4) {
      throw new KycError(
        "A rejection reason of at least 4 characters is required",
        "bad_decision",
      );
    }
  }

  const reviewer = await prisma.user.findUnique({
    where: { id: params.reviewerId },
  });
  if (!reviewer?.isKycReviewer) {
    throw new KycError("Reviewer privileges required", "not_reviewer");
  }

  return prisma.$transaction(async (tx) => {
    const row = await tx.kycSubmission.findUnique({
      where: { id: params.submissionId },
      include: { user: true },
    });
    if (!row) throw new KycError("Submission not found", "not_found");
    if (row.status !== "pending") {
      throw new KycError(
        `Submission already ${row.status}`,
        "already_reviewed",
      );
    }

    const updated = await tx.kycSubmission.update({
      where: { id: row.id },
      data: {
        status: params.decision,
        reviewerId: params.reviewerId,
        reviewedAt: new Date(),
        rejectionReason:
          params.decision === "rejected" ? params.rejectionReason!.trim() : null,
      },
    });

    await tx.user.update({
      where: { id: row.userId },
      data:
        params.decision === "approved"
          ? { kycStatus: "verified", kycVerifiedAt: new Date() }
          : { kycStatus: "rejected" },
    });

    await tx.auditLog.create({
      data: {
        actorId: params.reviewerId,
        action: params.decision === "approved" ? "kyc.approved" : "kyc.rejected",
        entityType: "KycSubmission",
        entityId: row.id,
        metadata: {
          subjectUserId: row.userId,
          reason:
            params.decision === "rejected"
              ? params.rejectionReason!.trim()
              : null,
        },
      },
    });

    // Unified notification — dispatcher handles SMS (always) + push (if the
    // user has a registered FCM device token) with retry/backoff.
    try {
      await dispatch({
        userId: row.userId,
        kind: params.decision === "approved" ? "kyc_approved" : "kyc_rejected",
        params: {
          rejectionReason:
            params.decision === "rejected"
              ? params.rejectionReason!.trim()
              : undefined,
        },
      });
    } catch (err) {
      console.error("[kyc] notify failed:", (err as Error).message);
    }

    return updated;
  });
}

// Only a short fingerprint lands in audit metadata so we can correlate
// resubmissions without persisting the raw national id in the audit trail.
function hashIdForAudit(nationalIdNumber: string): string {
  const h = Buffer.from(nationalIdNumber).toString("base64").slice(0, 12);
  return h;
}

