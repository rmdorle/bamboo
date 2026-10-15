import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { requireKycApproved } from "../middleware/requireKyc.js";
import { prisma } from "../lib/prisma.js";
import {
  createGroup,
  inviteMember,
  removeMember,
  replaceMember,
  assignPayoutPositions,
  randomizePayoutPositions,
  activateGroup,
  getGroupWithMembers,
} from "../services/group.service.js";
import {
  getGroupLedger,
  getGroupStatus,
  LedgerAccessError,
} from "../services/ledger.service.js";

const router = Router();

router.use(authenticate);

const createGroupSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional(),
  contributionAmount: z.number().positive(),
  currency: z.enum(["USD", "LRD"]),
  frequency: z.enum(["weekly", "biweekly", "monthly"]),
  maxMembers: z.number().int().min(2).max(20),
  visibility: z.enum(["private", "public"]).optional(),
  joinDeadline: z.string().datetime().optional(),
  slotsPerMember: z.number().int().min(1).max(5).optional(),
  recurring: z.boolean().optional(),
  durationMonths: z.number().int().min(1).max(6).optional(),
});

const inviteSchema = z.object({
  phoneNumber: z.string().regex(/^\+[1-9]\d{7,14}$/, "Phone number must be E.164"),
});

const positionsSchema = z.object({
  orderedUserIds: z.array(z.string().uuid()).min(2),
  randomize: z.boolean().optional(),
});

const idParamSchema = z.object({ id: z.string().uuid() });

const memberParamSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
});

const replaceMemberSchema = z.object({
  phoneNumber: z.string().regex(/^\+[1-9]\d{7,14}$/, "Phone number must be E.164"),
});

function handleServiceError(err: unknown, res: Response): boolean {
  const message = (err as Error).message ?? "Unexpected error";
  const lower = message.toLowerCase();
  if (lower.includes("not found")) {
    res.status(404).json({ error: message, code: 404 });
    return true;
  }
  if (lower.includes("access") || lower.includes("admin")) {
    res.status(403).json({ error: message, code: 403 });
    return true;
  }
  if (
    lower.includes("already") ||
    lower.includes("maximum") ||
    lower.includes("forming") ||
    lower.includes("positions") ||
    lower.includes("members")
  ) {
    res.status(409).json({ error: message, code: 409 });
    return true;
  }
  return false;
}

router.post("/", requireKycApproved, async (req, res, next) => {
  try {
    const body = createGroupSchema.parse(req.body);
    const group = await createGroup(req.user!.id, body);
    res.status(201).json({ data: group });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const group = await getGroupWithMembers(id, req.user!.id);
    res.json({ data: group });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.post("/:id/members", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const { phoneNumber } = inviteSchema.parse(req.body);
    const result = await inviteMember(id, req.user!.id, phoneNumber);
    res.status(201).json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.delete("/:id/members/:userId", async (req, res, next) => {
  try {
    const { id, userId } = memberParamSchema.parse(req.params);
    const result = await removeMember(id, req.user!.id, userId);
    res.json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.post("/:id/members/:userId/replace", async (req, res, next) => {
  try {
    const { id, userId } = memberParamSchema.parse(req.params);
    const { phoneNumber } = replaceMemberSchema.parse(req.body);
    const result = await replaceMember(id, req.user!.id, userId, phoneNumber);
    res.status(201).json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.put("/:id/positions", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const { orderedUserIds, randomize } = positionsSchema.parse(req.body);
    const members = randomize
      ? await randomizePayoutPositions(id, req.user!.id)
      : await assignPayoutPositions(id, req.user!.id, orderedUserIds);
    res.json({ data: members });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.post("/:id/activate", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const result = await activateGroup(id, req.user!.id);
    res.json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

// ---- Invite suggestions --------------------------------------------------

router.get("/:id/suggestions", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);

    const group = await prisma.susuGroup.findUnique({
      where: { id },
      select: { adminId: true },
    });
    if (!group) return res.status(404).json({ error: "Group not found" });
    if (group.adminId !== req.user!.id) return res.status(403).json({ error: "Admin only" });

    // Users already in this group (any status except removed)
    const existing = await prisma.groupMember.findMany({
      where: { groupId: id, status: { not: "removed" } },
      select: { userId: true },
    });
    const excludeIds = new Set([req.user!.id, ...existing.map((m) => m.userId)]);

    // Groups the admin is an active member of (other than this one)
    const myMemberships = await prisma.groupMember.findMany({
      where: { userId: req.user!.id, status: "active", groupId: { not: id } },
      select: { groupId: true },
    });
    const siblingGroupIds = myMemberships.map((m) => m.groupId);

    if (siblingGroupIds.length === 0) return res.json({ data: [] });

    // Verified, lookup-visible co-members not already in this group
    const candidates = await prisma.groupMember.findMany({
      where: {
        groupId: { in: siblingGroupIds },
        status: "active",
        userId: { notIn: [...excludeIds] },
        user: { kycStatus: "verified", appearInLookups: true },
      },
      select: {
        userId: true,
        user: { select: { id: true, displayName: true, phoneNumber: true, tier: true } },
      },
      distinct: ["userId"],
      take: 10,
    });

    return res.json({
      data: candidates.map((c) => ({
        id: c.user.id,
        displayName: c.user.displayName,
        phoneNumber: c.user.phoneNumber,
        tier: c.user.tier,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// ---- Transparency layer --------------------------------------------------

const ledgerQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.date().optional(),
});

function handleLedgerError(err: unknown, res: Response): boolean {
  if (err instanceof LedgerAccessError) {
    if (err.code === "not_found") {
      res.status(404).json({ error: err.message, code: 404 });
    } else {
      res.status(403).json({ error: err.message, code: 403 });
    }
    return true;
  }
  return false;
}

router.get("/:id/ledger", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const { limit, before } = ledgerQuerySchema.parse(req.query);
    const entries = await getGroupLedger(id, req.user!.id, { limit, before });
    res.json({ data: entries });
  } catch (err) {
    if (handleLedgerError(err, res)) return;
    next(err);
  }
});

router.get("/:id/status", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const status = await getGroupStatus(id, req.user!.id);
    res.json({ data: status });
  } catch (err) {
    if (handleLedgerError(err, res)) return;
    next(err);
  }
});

export default router;
