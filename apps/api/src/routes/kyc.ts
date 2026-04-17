import { Router, Response, Request } from "express";
import multer from "multer";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { requireKycReviewer } from "../middleware/requireKyc.js";
import { KycError, reviewKyc, submitKyc } from "../services/kyc.service.js";
import { assertAllowedImage, presignRead } from "../services/storage.service.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 2 },
});

const submitSchema = z.object({
  nationalIdNumber: z
    .string()
    .trim()
    .min(5, "National ID must be at least 5 characters")
    .max(64, "National ID too long")
    .regex(/^[A-Za-z0-9-]+$/, "National ID may only contain letters, digits, and dashes"),
  idType: z.enum(["national_id", "voter_card", "passport"]),
});

function handleKycError(err: unknown, res: Response): boolean {
  if (!(err instanceof KycError)) return false;
  const status =
    err.code === "not_found"
      ? 404
      : err.code === "not_reviewer"
        ? 403
        : err.code === "duplicate_id" ||
            err.code === "already_pending" ||
            err.code === "already_verified" ||
            err.code === "already_reviewed"
          ? 409
          : 400;
  res.status(status).json({ error: err.message, code: status, reason: err.code });
  return true;
}

// -----------------------------------------------------------------------------
// POST /kyc/submit — authenticated member submits ID + selfie for review
// -----------------------------------------------------------------------------

router.post(
  "/submit",
  authenticate,
  upload.fields([
    { name: "frontImage", maxCount: 1 },
    { name: "selfie", maxCount: 1 },
  ]),
  async (req: Request, res: Response, next) => {
    try {
      const body = submitSchema.parse(req.body);

      const files = req.files as
        | { frontImage?: Express.Multer.File[]; selfie?: Express.Multer.File[] }
        | undefined;
      const front = files?.frontImage?.[0];
      const selfie = files?.selfie?.[0];
      if (!front || !selfie) {
        res.status(400).json({
          error: "Both frontImage and selfie multipart files are required",
          code: 400,
          reason: "missing_images",
        });
        return;
      }

      try {
        assertAllowedImage(front.mimetype, front.size);
        assertAllowedImage(selfie.mimetype, selfie.size);
      } catch (err) {
        res.status(400).json({
          error: (err as Error).message,
          code: 400,
          reason: "invalid_image",
        });
        return;
      }

      const submission = await submitKyc({
        userId: req.user!.id,
        nationalIdNumber: body.nationalIdNumber,
        idType: body.idType,
        frontImage: {
          buffer: front.buffer,
          mimeType: front.mimetype,
          originalName: front.originalname,
        },
        selfieImage: {
          buffer: selfie.buffer,
          mimeType: selfie.mimetype,
          originalName: selfie.originalname,
        },
      });

      res.status(201).json({
        data: {
          id: submission.id,
          status: submission.status,
          submittedAt: submission.submittedAt.toISOString(),
        },
      });
    } catch (err) {
      if (handleKycError(err, res)) return;
      next(err);
    }
  },
);

// -----------------------------------------------------------------------------
// GET /kyc/me — caller's most recent submission + current user status
// -----------------------------------------------------------------------------

router.get("/me", authenticate, async (req, res, next) => {
  try {
    const [user, latest] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { kycStatus: true, kycVerifiedAt: true },
      }),
      prisma.kycSubmission.findFirst({
        where: { userId: req.user!.id },
        orderBy: { submittedAt: "desc" },
      }),
    ]);
    res.json({
      data: {
        kycStatus: user?.kycStatus ?? "unverified",
        kycVerifiedAt: user?.kycVerifiedAt?.toISOString() ?? null,
        latestSubmission: latest
          ? {
              id: latest.id,
              status: latest.status,
              idType: latest.idType,
              submittedAt: latest.submittedAt.toISOString(),
              reviewedAt: latest.reviewedAt?.toISOString() ?? null,
              rejectionReason: latest.rejectionReason,
            }
          : null,
      },
    });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// Internal admin endpoints — require isKycReviewer = true on the user row
// -----------------------------------------------------------------------------

const reviewParamsSchema = z.object({ id: z.string().uuid() });

const reviewBodySchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approved") }),
  z.object({
    decision: z.literal("rejected"),
    rejectionReason: z.string().min(4).max(1000),
  }),
]);

router.get(
  "/",
  authenticate,
  requireKycReviewer,
  async (req, res, next) => {
    try {
      const statusFilter = z
        .enum(["pending", "approved", "rejected"])
        .optional()
        .parse(req.query.status);
      const rows = await prisma.kycSubmission.findMany({
        where: statusFilter ? { status: statusFilter } : {},
        orderBy: [{ status: "asc" }, { submittedAt: "desc" }],
        take: 100,
        include: { user: { select: { id: true, phoneNumber: true, displayName: true } } },
      });
      res.json({ data: rows });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/:id",
  authenticate,
  requireKycReviewer,
  async (req, res, next) => {
    try {
      const { id } = reviewParamsSchema.parse(req.params);
      const row = await prisma.kycSubmission.findUnique({
        where: { id },
        include: { user: { select: { id: true, phoneNumber: true, displayName: true } } },
      });
      if (!row) {
        res.status(404).json({ error: "Submission not found", code: 404 });
        return;
      }
      const [frontUrl, selfieUrl] = await Promise.all([
        presignRead(row.frontImageUrl),
        presignRead(row.selfieUrl),
      ]);
      res.json({ data: { ...row, frontImageUrl: frontUrl, selfieUrl } });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/:id/review",
  authenticate,
  requireKycReviewer,
  async (req, res, next) => {
    try {
      const { id } = reviewParamsSchema.parse(req.params);
      const body = reviewBodySchema.parse(req.body);

      const updated = await reviewKyc({
        submissionId: id,
        reviewerId: req.user!.id,
        decision: body.decision,
        rejectionReason:
          body.decision === "rejected" ? body.rejectionReason : null,
      });
      res.json({
        data: {
          id: updated.id,
          status: updated.status,
          reviewedAt: updated.reviewedAt?.toISOString() ?? null,
          rejectionReason: updated.rejectionReason,
        },
      });
    } catch (err) {
      if (handleKycError(err, res)) return;
      next(err);
    }
  },
);

export default router;
