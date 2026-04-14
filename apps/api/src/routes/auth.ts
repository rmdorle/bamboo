import { Router } from "express";
import { z } from "zod";
import {
  sendOTP,
  verifyOTP,
  findOrCreateUser,
  createSession,
} from "../services/auth.service.js";
import { authenticate } from "../middleware/authenticate.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

const phoneSchema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, "Phone number must be in E.164 format (e.g. +231770000001)");

const sendOtpSchema = z.object({
  phoneNumber: phoneSchema,
});

const verifyOtpSchema = z.object({
  phoneNumber: phoneSchema,
  code: z.string().regex(/^\d{6}$/, "OTP code must be 6 digits"),
});

router.post("/send-otp", async (req, res, next) => {
  try {
    const { phoneNumber } = sendOtpSchema.parse(req.body);
    await sendOTP(phoneNumber);
    res.json({ data: null, message: "OTP sent" });
  } catch (err) {
    next(err);
  }
});

router.post("/verify-otp", async (req, res, next) => {
  try {
    const { phoneNumber, code } = verifyOtpSchema.parse(req.body);
    try {
      verifyOTP(phoneNumber, code);
    } catch (e) {
      res.status(401).json({ error: (e as Error).message, code: 401 });
      return;
    }
    const { user, isNew } = await findOrCreateUser(phoneNumber);
    const token = createSession(user.id, user.phoneNumber);
    res.json({ data: { token, user, isNew } });
  } catch (err) {
    next(err);
  }
});

router.get("/me", authenticate, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) {
      res.status(404).json({ error: "User not found", code: 404 });
      return;
    }
    res.json({ data: user });
  } catch (err) {
    next(err);
  }
});

export default router;
