import { Router } from "express";
import { prisma } from "../lib/prisma.js";

const router = Router();

router.get("/health", async (_req, res) => {
  let dbConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
  } catch {
    // DB not reachable
  }

  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    dbConnected,
  });
});

export default router;
