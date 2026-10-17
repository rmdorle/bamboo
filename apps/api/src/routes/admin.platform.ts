import { Router, Response, Request } from "express";
import { enqueueScoreRecompute } from "../jobs/scoreRecompute.enqueue.js";
import { z } from "zod";

function firstIp(req: Request): string | null {
  const xff = req.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  if (typeof raw === "string" && raw.length > 0) {
    return raw.split(",")[0]?.trim() ?? null;
  }
  return req.ip ?? null;
}
import {
  AdminAuthError,
  loginAdmin,
  writeAdminAudit,
} from "../services/adminAuth.service.js";
import {
  adminRateLimiter,
  authenticateAdmin,
  audited,
  requireAdminRole,
} from "../middleware/adminAuth.js";
import { reviewKyc, KycError } from "../services/kyc.service.js";
import { dispatch } from "../services/notifications.service.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

// -----------------------------------------------------------------------------
// POST /admin/auth/login — email + password, returns admin-audience JWT
// (8h TTL). Rate-limited by IP because no admin context exists yet.
// -----------------------------------------------------------------------------

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(256),
});

router.post("/auth/login", adminRateLimiter, async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const { token, admin } = await loginAdmin(body.email, body.password);
    await writeAdminAudit({
      adminId: admin.id,
      action: "admin.login",
      targetType: "AdminUser",
      targetId: admin.id,
      ipAddress: firstIp(req),
      userAgent: req.headers["user-agent"] ?? null,
    });
    res.json({ data: { token, admin } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      res.status(err.code === "not_configured" ? 500 : 401).json({
        error: err.message,
        code: err.code === "not_configured" ? 500 : 401,
        reason: err.code,
      });
      return;
    }
    next(err);
  }
});

// Everything below requires a valid admin token + rate-limit.
router.use(authenticateAdmin, adminRateLimiter);

// -----------------------------------------------------------------------------
// KYC MANAGEMENT — reviewer or super_admin
// -----------------------------------------------------------------------------

const kycRoles = requireAdminRole(["reviewer", "super_admin"]);
const idParam = z.object({ id: z.string().uuid() });

router.get(
  "/kyc/pending",
  kycRoles,
  audited({ action: "admin.kyc.list_pending", targetType: "KycSubmission", targetIdFrom: () => "*" }),
  async (_req, res, next) => {
    try {
      const rows = await prisma.kycSubmission.findMany({
        where: { status: "pending" },
        orderBy: { submittedAt: "asc" },
        take: 200,
        include: { user: { select: { id: true, phoneNumber: true, displayName: true } } },
      });
      res.json({ data: rows });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/kyc/:id/approve",
  kycRoles,
  audited({ action: "admin.kyc.approve", targetType: "KycSubmission", targetIdFrom: (req) => req.params.id }),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const updated = await reviewKycAsAdmin(req.admin!.id, id, "approved");
      res.json({ data: updated });
    } catch (err) {
      if (handleKycError(err, res)) return;
      next(err);
    }
  },
);

const rejectSchema = z.object({ reason: z.string().min(4).max(1000) });

router.post(
  "/kyc/:id/reject",
  kycRoles,
  audited({ action: "admin.kyc.reject", targetType: "KycSubmission", targetIdFrom: (req) => req.params.id }),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { reason } = rejectSchema.parse(req.body);
      const updated = await reviewKycAsAdmin(req.admin!.id, id, "rejected", reason);
      res.json({ data: updated });
    } catch (err) {
      if (handleKycError(err, res)) return;
      next(err);
    }
  },
);

// -----------------------------------------------------------------------------
// GROUP OVERSIGHT — super_admin only
// -----------------------------------------------------------------------------

const superAdmin = requireAdminRole(["super_admin"]);

router.get(
  "/groups",
  superAdmin,
  audited({ action: "admin.groups.list", targetType: "SusuGroup", targetIdFrom: () => "*" }),
  async (req, res, next) => {
    try {
      const statusFilter = z
        .enum(["forming", "active", "completed"])
        .optional()
        .parse(req.query.status);
      const rows = await prisma.susuGroup.findMany({
        where: statusFilter ? { status: statusFilter } : {},
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        take: 200,
        include: {
          _count: { select: { members: true } },
          rounds: {
            where: { status: "active" },
            take: 1,
            select: { roundNumber: true, dueDate: true, totalCollected: true, totalExpected: true },
          },
          admin: { select: { id: true, phoneNumber: true, displayName: true } },
        },
      });
      res.json({
        data: rows.map((g) => ({
          id: g.id,
          name: g.name,
          status: g.status,
          visibility: g.visibility,
          pausedAt: g.pausedAt?.toISOString() ?? null,
          pauseReason: g.pauseReason,
          maxMembers: g.maxMembers,
          memberCount: g._count.members,
          currentRound: g.rounds[0] ?? null,
          admin: g.admin,
          createdAt: g.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/groups/:id",
  superAdmin,
  audited({ action: "admin.groups.detail", targetType: "SusuGroup", targetIdFrom: (req) => req.params.id }),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const group = await prisma.susuGroup.findUnique({
        where: { id },
        include: {
          admin: { select: { id: true, phoneNumber: true, displayName: true } },
          members: {
            include: { user: { select: { id: true, phoneNumber: true, displayName: true } } },
            orderBy: { payoutPosition: "asc" },
          },
          rounds: { orderBy: { roundNumber: "asc" } },
        },
      });
      if (!group) {
        res.status(404).json({ error: "Group not found", code: 404 });
        return;
      }
      const auditTrail = await prisma.ledgerEntry.findMany({
        where: { groupId: id },
        orderBy: { timestamp: "desc" },
        take: 200,
      });
      res.json({ data: { group, auditTrail } });
    } catch (err) {
      next(err);
    }
  },
);

const pauseSchema = z.object({ reason: z.string().min(4).max(500) });

router.post(
  "/groups/:id/pause",
  superAdmin,
  audited({ action: "admin.groups.pause", targetType: "SusuGroup", targetIdFrom: (req) => req.params.id }),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { reason } = pauseSchema.parse(req.body);
      const group = await prisma.susuGroup.findUnique({ where: { id } });
      if (!group) {
        res.status(404).json({ error: "Group not found", code: 404 });
        return;
      }
      if (group.pausedAt) {
        res.status(409).json({ error: "Group already paused", code: 409 });
        return;
      }
      const updated = await prisma.susuGroup.update({
        where: { id },
        data: { pausedAt: new Date(), pauseReason: reason },
      });
      res.json({
        data: {
          id: updated.id,
          pausedAt: updated.pausedAt?.toISOString() ?? null,
          pauseReason: updated.pauseReason,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// NOTE: there is NO /admin/groups/:id/disburse or /payout endpoint.
// Super admins cannot manually trigger payouts or move funds. Payout
// disbursement remains exclusively with the automated engine
// (payout.service.ts → disburse_payout() DB function).

// -----------------------------------------------------------------------------
// USER MANAGEMENT — super_admin only
// -----------------------------------------------------------------------------

const phoneParamSchema = z.object({
  phone: z.string().regex(/^(\+|%2B)?[1-9]\d{7,14}$/),
});

router.get(
  "/users/:phone",
  superAdmin,
  audited({ action: "admin.users.lookup", targetType: "User", targetIdFrom: (req) => req.params.phone }),
  async (req, res, next) => {
    try {
      const phoneRaw = Array.isArray(req.params.phone)
        ? req.params.phone[0]
        : req.params.phone;
      const raw = decodeURIComponent(phoneRaw ?? "");
      const phone = raw.startsWith("+") ? raw : `+${raw.replace(/^\+?/, "")}`;
      const { phone: normalized } = phoneParamSchema.parse({ phone });
      const user = await prisma.user.findUnique({
        where: { phoneNumber: normalized.startsWith("+") ? normalized : `+${normalized}` },
        include: {
          memberships: { include: { group: { select: { id: true, name: true, status: true } } } },
          kycSubmissions: {
            orderBy: { submittedAt: "desc" },
            take: 5,
            select: {
              id: true,
              status: true,
              idType: true,
              submittedAt: true,
              reviewedAt: true,
              rejectionReason: true,
            },
          },
          _count: { select: { contributions: true, roundsReceived: true } },
        },
      });
      if (!user) {
        res.status(404).json({ error: "User not found", code: 404 });
        return;
      }
      res.json({ data: user });
    } catch (err) {
      next(err);
    }
  },
);

const suspendSchema = z.object({ reason: z.string().min(4).max(500) });

router.post(
  "/users/:id/suspend",
  superAdmin,
  audited({ action: "admin.users.suspend", targetType: "User", targetIdFrom: (req) => req.params.id }),
  async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { reason } = suspendSchema.parse(req.body);
      const user = await prisma.user.findUnique({ where: { id } });
      if (!user) {
        res.status(404).json({ error: "User not found", code: 404 });
        return;
      }
      if (user.suspendedAt) {
        res.status(409).json({ error: "User already suspended", code: 409 });
        return;
      }
      const updated = await prisma.user.update({
        where: { id },
        data: { suspendedAt: new Date(), suspendReason: reason },
      });
      // Revoke every active refresh token so the user is kicked out immediately.
      await prisma.refreshToken.updateMany({
        where: { userId: id, revoked: false },
        data: { revoked: true, revokedAt: new Date() },
      });
      // Suspension zeroes out the verification bucket — recompute immediately.
      enqueueScoreRecompute(updated.id, { priority: 10, reason: 'user_suspended' }).catch(() => {});

      res.json({
        data: {
          id: updated.id,
          suspendedAt: updated.suspendedAt?.toISOString() ?? null,
          suspendReason: updated.suspendReason,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// -----------------------------------------------------------------------------
// FINANCIAL REPORTING — super_admin only (read-only, no mutations)
// -----------------------------------------------------------------------------

router.get(
  "/reports/daily",
  superAdmin,
  audited({ action: "admin.reports.daily", targetType: "Report", targetIdFrom: () => "daily" }),
  async (_req, res, next) => {
    try {
      const start = new Date();
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
      const agg = await prisma.contribution.aggregate({
        where: {
          status: { in: ["confirmed", "paid_out"] },
          paidAt: { gte: start, lt: end },
        },
        _sum: { amount: true },
        _count: true,
      });
      const byCurrency = await prisma.contribution.groupBy({
        by: ["currency"],
        where: {
          status: { in: ["confirmed", "paid_out"] },
          paidAt: { gte: start, lt: end },
        },
        _sum: { amount: true },
        _count: true,
      });
      res.json({
        data: {
          windowStart: start.toISOString(),
          windowEnd: end.toISOString(),
          contributionCount: agg._count,
          totalAmount: agg._sum.amount?.toString() ?? "0",
          byCurrency: byCurrency.map((b) => ({
            currency: b.currency,
            count: b._count,
            total: b._sum.amount?.toString() ?? "0",
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/reports/payouts",
  superAdmin,
  audited({ action: "admin.reports.payouts", targetType: "Report", targetIdFrom: () => "payouts" }),
  async (_req, res, next) => {
    try {
      const now = new Date();
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const payouts = await prisma.ledgerEntry.findMany({
        where: {
          actionType: "payout_sent",
          timestamp: { gte: start, lt: end },
        },
        orderBy: { timestamp: "desc" },
        include: {
          member: { select: { id: true, phoneNumber: true, displayName: true } },
          group: { select: { id: true, name: true } },
        },
        take: 500,
      });
      const total = payouts.reduce((acc, p) => acc + Number(p.amount ?? 0), 0);
      res.json({
        data: {
          windowStart: start.toISOString(),
          windowEnd: end.toISOString(),
          count: payouts.length,
          totalAmount: total.toFixed(2),
          payouts: payouts.map((p) => ({
            id: p.id,
            groupId: p.groupId,
            groupName: p.group.name,
            recipientId: p.memberId,
            recipientName: p.member?.displayName ?? p.member?.phoneNumber ?? null,
            roundNumber: p.roundNumber,
            amount: p.amount?.toString() ?? null,
            currency: p.currency,
            mobileRef: p.mobileRef,
            timestamp: p.timestamp.toISOString(),
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/reports/late",
  superAdmin,
  audited({ action: "admin.reports.late", targetType: "Report", targetIdFrom: () => "late" }),
  async (_req, res, next) => {
    try {
      const now = new Date();
      const rounds = await prisma.susuRound.findMany({
        where: { status: "active", dueDate: { lt: now }, group: { status: "active" } },
        include: {
          group: {
            include: {
              members: {
                where: { status: "active" },
                include: { user: { select: { id: true, phoneNumber: true, displayName: true } } },
              },
            },
          },
          contributions: {
            select: { contributorId: true, status: true },
          },
        },
      });

      const late: Array<{
        userId: string;
        phoneNumber: string;
        displayName: string | null;
        groupId: string;
        groupName: string;
        roundNumber: number;
        dueDate: string;
        hoursLate: number;
      }> = [];
      for (const r of rounds) {
        if (!r.dueDate) continue;
        const paid = new Set(
          r.contributions
            .filter((c) => c.status === "confirmed" || c.status === "paid_out")
            .map((c) => c.contributorId),
        );
        for (const m of r.group.members) {
          if (!paid.has(m.userId)) {
            late.push({
              userId: m.userId,
              phoneNumber: m.user.phoneNumber,
              displayName: m.user.displayName,
              groupId: r.groupId,
              groupName: r.group.name,
              roundNumber: r.roundNumber,
              dueDate: r.dueDate.toISOString(),
              hoursLate: Math.round((now.getTime() - r.dueDate.getTime()) / 3_600_000),
            });
          }
        }
      }
      res.json({ data: { count: late.length, members: late } });
    } catch (err) {
      next(err);
    }
  },
);

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Review KYC under an admin identity. Reuses the existing reviewKyc() service
 * for the state transition and user notification, but wraps it so the
 * reviewerId recorded on the submission is the admin's id. We store the
 * admin in the submission.reviewerId field even though it's technically a
 * cross-table reference — kept as TEXT in storage (kycSubmission.reviewerId
 * is UUID FK to users; we store the admin id anyway and use admin_audit_log
 * for the authoritative staff trail).
 */
async function reviewKycAsAdmin(
  adminId: string,
  submissionId: string,
  decision: "approved" | "rejected",
  reason?: string,
) {
  // Use the service's internal logic but bypass its "reviewer must be a
  // user.isKycReviewer" check by doing the work directly.
  const row = await prisma.kycSubmission.findUnique({
    where: { id: submissionId },
    include: { user: true },
  });
  if (!row) throw new KycError("Submission not found", "not_found");
  if (row.status !== "pending") {
    throw new KycError(`Submission already ${row.status}`, "already_reviewed");
  }
  if (decision === "rejected" && (!reason || reason.trim().length < 4)) {
    throw new KycError("Rejection reason required", "bad_decision");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const upd = await tx.kycSubmission.update({
      where: { id: row.id },
      data: {
        status: decision,
        reviewedAt: new Date(),
        rejectionReason: decision === "rejected" ? reason!.trim() : null,
        // Do NOT set reviewerId — that column FKs to users, not admin_users.
      },
    });
    await tx.user.update({
      where: { id: row.userId },
      data:
        decision === "approved"
          ? { kycStatus: "verified", kycVerifiedAt: new Date() }
          : { kycStatus: "rejected" },
    });
    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: decision === "approved" ? "admin.kyc.approved" : "admin.kyc.rejected",
        targetType: "KycSubmission",
        targetId: row.id,
        metadata: {
          subjectUserId: row.userId,
          reason: decision === "rejected" ? reason!.trim() : null,
        },
      },
    });
    return upd;
  });

  // Notify the user via the unified dispatcher (SMS + push).
  try {
    await dispatch({
      userId: row.userId,
      kind: decision === "approved" ? "kyc_approved" : "kyc_rejected",
      params: { rejectionReason: decision === "rejected" ? reason!.trim() : undefined },
    });
  } catch (err) {
    console.error("[admin.kyc] notify failed:", (err as Error).message);
  }

  // KYC decision changes the verification bucket — recompute at high priority.
  enqueueScoreRecompute(row.userId, {
    priority: 10,
    reason: decision === "approved" ? "kyc_approved" : "kyc_rejected",
  }).catch(() => {});

  return updated;
}

function handleKycError(err: unknown, res: Response): boolean {
  if (!(err instanceof KycError)) return false;
  const status =
    err.code === "not_found" ? 404 : err.code === "already_reviewed" ? 409 : 400;
  res.status(status).json({ error: err.message, code: status, reason: err.code });
  return true;
}

// -----------------------------------------------------------------------------
// CIRCLE SCORE — admin debug view
// GET /admin/score/:userId — full ScoreResult + raw bucket breakdowns + event
//   history (last 50 events) + force-recompute capability.
// -----------------------------------------------------------------------------

import { z as zScore } from "zod";
import {
  computeAndPersistScore,
} from "../services/circleScore/circleScore.service.js";

const scoreIdParam = zScore.object({ id: zScore.string().uuid() });

router.get(
  "/score/:id",
  kycRoles,
  audited({
    action: "admin.score.view",
    targetType: "User",
    targetIdFrom: (req) => req.params.id,
  }),
  async (req, res, next) => {
    try {
      const { id: userId } = scoreIdParam.parse(req.params);

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          displayName: true,
          phoneNumber: true,
          kycStatus: true,
          currentScore: true,
          tier: true,
          requiresProbationaryCycle: true,
          probationUntil: true,
          suspendedAt: true,
          createdAt: true,
        },
      });

      if (!user) {
        res.status(404).json({ error: "User not found", code: 404 });
        return;
      }

      // Fresh recompute (skip cache so admin always sees current data)
      const scoreResult = await computeAndPersistScore(userId, {
        skipCache: true,
        reason: "admin_debug_view",
      });

      // Last 50 score events for the trend feed
      const recentEvents = await prisma.scoreEvent.findMany({
        where: { userId },
        orderBy: { timestamp: "desc" },
        take: 50,
        select: {
          id: true,
          timestamp: true,
          delta: true,
          reason: true,
          bucket: true,
          scoreBefore: true,
          scoreAfter: true,
        },
      });

      // 30-day trend: delta sum over the window
      const cutoff30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const trend30d = recentEvents
        .filter((e) => e.timestamp >= cutoff30d)
        .reduce((sum, e) => sum + e.delta, 0);

      res.json({
        data: {
          user: {
            id: user.id,
            displayName: user.displayName,
            phoneNumber: user.phoneNumber,
            kycStatus: user.kycStatus,
            currentScore: user.currentScore,
            tier: user.tier,
            requiresProbationaryCycle: user.requiresProbationaryCycle,
            probationUntil: user.probationUntil?.toISOString() ?? null,
            suspendedAt: user.suspendedAt?.toISOString() ?? null,
            memberSince: user.createdAt.toISOString(),
          },
          scoreResult,
          recentEvents,
          trend30d,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
