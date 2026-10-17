import { Router, Response } from "express";
import { z } from "zod";
import {
  AuthError,
  loginAfterOtp,
  revokeRefreshToken,
  rotateRefreshToken,
  sendOTP,
  verifyOTP,
} from "../services/auth.service.js";
import { authenticate } from "../middleware/authenticate.js";
import { authRateLimiter, refreshRateLimiter } from "../middleware/rateLimiter.js";
import { prisma } from "../lib/prisma.js";

const router = Router();

const phoneSchema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, "Phone number must be in E.164 format (e.g. +231770000001)");

const sendOtpSchema = z.object({ phoneNumber: phoneSchema });

const verifyOtpSchema = z.object({
  phoneNumber: phoneSchema,
  code: z.string().regex(/^\d{6}$/, "OTP code must be 6 digits"),
  deviceId: z.string().min(6).max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});

const logoutSchema = z.object({
  refreshToken: z.string().min(20),
});

function handleAuthError(err: unknown, res: Response): boolean {
  if (!(err instanceof AuthError)) return false;
  const status =
    err.code === "jwt_not_configured"
      ? 500
      : err.code === "locked" || err.code === "too_many_attempts"
        ? 429
        : err.code === "suspended"
          ? 403
        : err.code === "refresh_expired" || err.code === "refresh_revoked"
          ? 401
          : 401;
  if (err.retryAfterSeconds) {
    res.setHeader("Retry-After", String(err.retryAfterSeconds));
  }
  res.status(status).json({
    error: err.message,
    code: status,
    reason: err.code,
    retryAfterSeconds: err.retryAfterSeconds,
  });
  return true;
}

// ---- /auth/send-otp ---------------------------------------------------------

router.post("/send-otp", authRateLimiter, async (req, res, next) => {
  try {
    const { phoneNumber } = sendOtpSchema.parse(req.body);
    await sendOTP(phoneNumber);
    res.json({ data: null, message: "Verification code sent" });
  } catch (err) {
    if (handleAuthError(err, res)) return;
    next(err);
  }
});

// ---- /auth/verify-otp -------------------------------------------------------

router.post("/verify-otp", authRateLimiter, async (req, res, next) => {
  try {
    const { phoneNumber, code, deviceId } = verifyOtpSchema.parse(req.body);
    await verifyOTP(phoneNumber, code);

    const session = await loginAfterOtp({ phoneNumber, deviceId });
    res.json({
      data: {
        user: session.user,
        isNew: session.isNew,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        refreshExpiresAt: session.refreshExpiresAt.toISOString(),
      },
    });
  } catch (err) {
    if (handleAuthError(err, res)) return;
    next(err);
  }
});

// ---- /auth/refresh ----------------------------------------------------------

router.post("/refresh", refreshRateLimiter, async (req, res, next) => {
  try {
    const { refreshToken } = refreshSchema.parse(req.body);
    const rotated = await rotateRefreshToken(refreshToken);
    res.json({
      data: {
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        refreshExpiresAt: rotated.refreshExpiresAt.toISOString(),
      },
    });
  } catch (err) {
    if (handleAuthError(err, res)) return;
    next(err);
  }
});

// ---- /auth/logout -----------------------------------------------------------

router.post("/logout", refreshRateLimiter, async (req, res, next) => {
  try {
    const { refreshToken } = logoutSchema.parse(req.body);
    await revokeRefreshToken(refreshToken);
    res.json({ data: { revoked: true } });
  } catch (err) {
    if (handleAuthError(err, res)) return;
    next(err);
  }
});

// ---- /auth/me ---------------------------------------------------------------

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
