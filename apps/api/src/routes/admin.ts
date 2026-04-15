import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { previewNotifications } from "../jobs/notifications.job.js";
import {
  getMissedPaymentsForGroup,
  resendReminder,
} from "../services/missedPayment.service.js";
import { prisma } from "../lib/prisma.js";

const router = Router();
router.use(authenticate);

async function requireAnyGroupAdmin(userId: string): Promise<boolean> {
  const count = await prisma.susuGroup.count({ where: { adminId: userId } });
  return count > 0;
}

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
  if (lower.includes("invalid")) {
    res.status(400).json({ error: message, code: 400 });
    return true;
  }
  return false;
}

router.get("/notifications/preview", async (req, res, next) => {
  try {
    if (!(await requireAnyGroupAdmin(req.user!.id))) {
      res.status(403).json({ error: "Admin access required", code: 403 });
      return;
    }
    const preview = await previewNotifications();
    res.json({ data: preview });
  } catch (err) {
    next(err);
  }
});

const groupIdSchema = z.object({ groupId: z.string().uuid() });

router.get("/groups/:groupId/missed", async (req, res, next) => {
  try {
    const { groupId } = groupIdSchema.parse(req.params);
    const missed = await getMissedPaymentsForGroup(groupId, req.user!.id);
    res.json({ data: missed });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

const reminderIdSchema = z.object({ id: z.string().min(1) });

router.post("/contributions/:id/resend-reminder", async (req, res, next) => {
  try {
    const { id } = reminderIdSchema.parse(req.params);
    const entry = await resendReminder(id, req.user!.id);
    res.json({ data: entry });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

export default router;
