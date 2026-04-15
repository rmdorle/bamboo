import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  fileHardshipRequest,
  listHardshipRequestsForUser,
  type HardshipCategory,
} from "../services/hardship.service.js";

const router = Router();
router.use(authenticate);

const CATEGORIES: HardshipCategory[] = [
  "medical",
  "family_emergency",
  "school_fees",
  "business_loss",
  "other",
];

const createSchema = z.object({
  category: z.enum(CATEGORIES as [HardshipCategory, ...HardshipCategory[]]),
  reason: z.string().min(10).max(2000),
  groupId: z.string().uuid().optional(),
});

/**
 * POST /api/v1/hardship-requests
 * Logs a hardship request and returns it. NO financial side effect.
 * There is deliberately no endpoint anywhere that allows withdrawing funds
 * in response to a hardship request.
 */
router.post("/", async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const created = await fileHardshipRequest({
      userId: req.user!.id,
      category: body.category,
      reason: body.reason,
      groupId: body.groupId ?? null,
    });
    res.status(201).json({
      data: created,
      notice: "Request recorded. An admin will reach out. No funds have been moved.",
    });
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const list = await listHardshipRequestsForUser(req.user!.id);
    res.json({ data: list });
  } catch (err) {
    next(err);
  }
});

export default router;
