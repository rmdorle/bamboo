import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  recordContribution,
  confirmContribution,
  getRoundStatus,
} from "../services/contribution.service.js";

const router = Router();

router.use(authenticate);

const recordSchema = z.object({
  roundId: z.string().uuid(),
  contributorId: z.string().uuid(),
  amount: z.number().positive(),
  currency: z.enum(["USD", "LRD"]),
  paymentMethod: z.enum(["orange", "lonestar", "cash"]),
  transactionRef: z.string().trim().min(1).optional(),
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
    lower.includes("required") ||
    lower.includes("not an active") ||
    lower.includes("completed") ||
    lower.includes("cannot")
  ) {
    res.status(409).json({ error: message, code: 409 });
    return true;
  }
  return false;
}

router.post("/", async (req, res, next) => {
  try {
    const body = recordSchema.parse(req.body);
    const contribution = await recordContribution(req.user!.id, body);
    res.status(201).json({ data: contribution });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.patch("/:id/confirm", async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const contribution = await confirmContribution(req.user!.id, id);
    res.json({ data: contribution });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

export default router;

// Export an auxiliary router for the /groups/:groupId/rounds/:roundId/contributions path.
export const roundContributionsRouter = Router({ mergeParams: true });
roundContributionsRouter.use(authenticate);

const roundParamsSchema = z.object({
  groupId: z.string().uuid(),
  roundId: z.string().uuid(),
});

roundContributionsRouter.get("/", async (req, res, next) => {
  try {
    const { groupId, roundId } = roundParamsSchema.parse(req.params);
    const status = await getRoundStatus(groupId, roundId, req.user!.id);
    res.json({ data: status });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});
