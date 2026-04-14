import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  createGroup,
  inviteMember,
  assignPayoutPositions,
  randomizePayoutPositions,
  activateGroup,
  getGroupWithMembers,
} from "../services/group.service.js";

const router = Router();

router.use(authenticate);

const createGroupSchema = z.object({
  name: z.string().min(2).max(100),
  contributionAmount: z.number().positive(),
  currency: z.enum(["USD", "LRD"]),
  frequency: z.enum(["weekly", "biweekly", "monthly"]),
  maxMembers: z.number().int().min(2).max(20),
});

const inviteSchema = z.object({
  phoneNumber: z.string().regex(/^\+[1-9]\d{7,14}$/, "Phone number must be E.164"),
});

const positionsSchema = z.object({
  orderedUserIds: z.array(z.string().uuid()).min(2),
  randomize: z.boolean().optional(),
});

const idParamSchema = z.object({ id: z.string().uuid() });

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

router.post("/", async (req, res, next) => {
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

export default router;
