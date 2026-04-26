import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { authenticate } from "../middleware/authenticate.js";

const router = Router();

const DEFAULT_RATE = 194.5;

router.get("/exchange-rate", authenticate, async (_req, res) => {
  const row = await prisma.exchangeRate.findFirst({
    orderBy: { recordedAt: "desc" },
  });

  res.json({
    data: {
      usdToLrd: row ? Number(row.usdToLrd) : DEFAULT_RATE,
      recordedAt: row?.recordedAt ?? null,
    },
  });
});

export default router;
