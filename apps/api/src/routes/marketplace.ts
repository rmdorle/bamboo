import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { requireKycApproved } from "../middleware/requireKyc.js";
import { listOpenGroups, joinOpenGroup } from "../services/marketplace.service.js";

const router = Router();
router.use(authenticate);

const idParamSchema = z.object({ id: z.string().uuid() });

function handleError(err: unknown, res: Response): boolean {
  const message = (err as Error).message ?? "Unexpected error";
  const lower = message.toLowerCase();
  if (lower.includes("not found")) {
    res.status(404).json({ error: message, code: 404 });
    return true;
  }
  if (
    lower.includes("already") ||
    lower.includes("full") ||
    lower.includes("deadline") ||
    lower.includes("not accepting") ||
    lower.includes("not open") ||
    lower.includes("admin is already")
  ) {
    res.status(409).json({ error: message, code: 409 });
    return true;
  }
  return false;
}

router.get("/groups", async (req, res, next) => {
  try {
    const groups = await listOpenGroups(req.user!.id);
    res.json({ data: groups });
  } catch (err) {
    next(err);
  }
});

router.post("/groups/:id/join", requireKycApproved, async (req, res, next) => {
  try {
    const { id } = idParamSchema.parse(req.params);
    const result = await joinOpenGroup(req.user!.id, id);
    res.status(201).json({ data: { groupId: result.group.id, memberId: result.member.id } });
  } catch (err) {
    if (handleError(err, res)) return;
    next(err);
  }
});

export default router;
