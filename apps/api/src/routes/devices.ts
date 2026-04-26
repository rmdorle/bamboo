import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { prisma } from "../lib/prisma.js";

const router = Router();
router.use(authenticate);

/**
 * GET /api/v1/devices — list the caller's non-revoked device tokens.
 */
router.get("/", async (req, res, next) => {
  try {
    const devices = await prisma.deviceToken.findMany({
      where: { userId: req.user!.id, revokedAt: null },
      select: { id: true, token: true, platform: true, createdAt: true, lastSeenAt: true },
      orderBy: { lastSeenAt: "desc" },
    });
    res.json({ data: devices });
  } catch (err) {
    next(err);
  }
});

const registerSchema = z.object({
  token: z.string().min(16).max(4096),
  platform: z.enum(["ios", "android", "web"]),
});

/**
 * POST /api/v1/devices — register/refresh an FCM device token. Idempotent:
 * the `token` column is unique, so re-registering the same token for the same
 * user just bumps lastSeenAt. If the token was revoked on a different user
 * (reassigned phone), we re-bind it to the caller and un-revoke.
 */
router.post("/", async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const row = await prisma.deviceToken.upsert({
      where: { token: body.token },
      create: {
        userId: req.user!.id,
        token: body.token,
        platform: body.platform,
      },
      update: {
        userId: req.user!.id,
        platform: body.platform,
        lastSeenAt: new Date(),
        revokedAt: null,
      },
    });
    res.status(201).json({
      data: { id: row.id, platform: row.platform, lastSeenAt: row.lastSeenAt },
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/:token", async (req, res, next) => {
  try {
    const token = z.string().parse(req.params.token);
    await prisma.deviceToken.updateMany({
      where: { token, userId: req.user!.id },
      data: { revokedAt: new Date() },
    });
    res.json({ data: { revoked: true } });
  } catch (err) {
    next(err);
  }
});

export default router;
