import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { prisma } from "../lib/prisma.js";
import {
  getMemberReliability,
  logReliabilityView,
} from "../services/reliability.service.js";

const router = Router();
router.use(authenticate);

const lookupSchema = z.object({
  phoneNumber: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, "Phone number must be E.164"),
});

/**
 * Look up reliability by phone number — used in the invite flow so a group
 * admin can see an existing Bamboo member's score before adding them.
 * Returns { exists: false } for unknown numbers.
 */
router.get("/by-phone", async (req, res, next) => {
  try {
    const { phoneNumber } = lookupSchema.parse({ phoneNumber: req.query.phoneNumber });
    const user = await prisma.user.findUnique({
      where: { phoneNumber },
      select: { id: true, phoneNumber: true, displayName: true },
    });
    if (!user) {
      res.json({ data: { exists: false as const } });
      return;
    }
    const reliability = await getMemberReliability(user.id);
    await logReliabilityView(req.user!.id, user.id);
    res.json({
      data: {
        exists: true as const,
        user,
        reliability,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
