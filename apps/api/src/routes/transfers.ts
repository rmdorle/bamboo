import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  lookupRecipient,
  initiateTransfer,
  getTransferHistory,
} from "../services/directTransfer.service.js";

const router = Router();
router.use(authenticate);

const lookupSchema = z.object({
  phone: z.string().min(1),
});

const initiateSchema = z.object({
  recipientPhone: z.string().min(1),
  amount: z.number().positive(),
  currency: z.enum(["USD", "LRD"]),
  paymentMethod: z.enum(["orange", "lonestar"]),
  note: z.string().max(200).optional(),
});

router.post("/lookup", async (req, res, next) => {
  try {
    const { phone } = lookupSchema.parse(req.body);
    const profile = await lookupRecipient(phone);
    res.json({ data: profile });
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 404) {
      res.status(404).json({ error: "No Bamboo account found with that number" });
      return;
    }
    if (statusCode === 403) {
      res.status(403).json({ error: (err as Error).message });
      return;
    }
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const body = initiateSchema.parse(req.body);
    const result = await initiateTransfer({ senderId: req.user!.id, ...body });
    res.status(201).json({ data: result });
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 400 || statusCode === 404 || statusCode === 409) {
      res.status(statusCode).json({ error: (err as Error).message });
      return;
    }
    if (statusCode !== undefined && statusCode >= 500) {
      res.status(503).json({ error: (err as Error).message });
      return;
    }
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const transfers = await getTransferHistory(req.user!.id);
    res.json({ data: transfers });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const { prisma } = await import("../lib/prisma.js");
    const transfer = await prisma.directTransfer.findUnique({
      where: { id: req.params.id },
      include: {
        sender: { select: { id: true, displayName: true, phoneNumber: true } },
        recipient: { select: { id: true, displayName: true, phoneNumber: true } },
      },
    });
    if (!transfer) {
      res.status(404).json({ error: "Transfer not found" });
      return;
    }
    if (transfer.senderId !== req.user!.id && transfer.recipientId !== req.user!.id) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    res.json({ data: transfer });
  } catch (err) {
    next(err);
  }
});

export default router;
