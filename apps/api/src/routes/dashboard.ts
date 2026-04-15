import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  getMemberDashboard,
  getAdminDashboard,
} from "../services/dashboard.service.js";

const router = Router();
router.use(authenticate);

function handleServiceError(err: unknown, res: Response): boolean {
  const message = (err as Error).message ?? "Unexpected error";
  const lower = message.toLowerCase();
  if (lower.includes("not found")) {
    res.status(404).json({ error: message, code: 404 });
    return true;
  }
  if (lower.includes("admin") || lower.includes("access")) {
    res.status(403).json({ error: message, code: 403 });
    return true;
  }
  return false;
}

router.get("/member", async (req, res, next) => {
  try {
    const data = await getMemberDashboard(req.user!.id);
    res.json({ data });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

const groupIdSchema = z.object({ groupId: z.string().uuid() });

router.get("/admin/:groupId", async (req, res, next) => {
  try {
    const { groupId } = groupIdSchema.parse(req.params);
    const data = await getAdminDashboard(req.user!.id, groupId);
    res.json({ data });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

export default router;
