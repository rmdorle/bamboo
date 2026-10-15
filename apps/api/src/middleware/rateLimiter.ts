import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request, Response } from "express";

function phoneKey(req: Request, res: Response): string {
  // Prefer phoneNumber from the body so limiting is per-identity. Fall back
  // to the remote address when the body is missing so drive-by requests
  // without a phoneNumber still get limited.
  const body = req.body as { phoneNumber?: unknown } | undefined;
  const phone = typeof body?.phoneNumber === "string" ? body.phoneNumber.trim() : null;
  if (phone && phone.length > 0) return `phone:${phone}`;
  // ipKeyGenerator normalizes IPv6 to a /64 prefix so one user can't rotate
  // addresses to bypass the limit.
  return `ip:${ipKeyGenerator(req.ip ?? "unknown", 64)}`;
}

/**
 * 5 requests per phone number per hour. Applied to every /auth/* endpoint
 * that accepts a phone number. Responds 429 with a Retry-After header.
 * In development the limit is raised to 1000 so local testing is never blocked.
 */
export const authRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: process.env.NODE_ENV === "development" ? 1000 : 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: phoneKey,
  handler: (_req, res) => {
    res.status(429).json({
      error: "Too many auth requests. Try again in an hour.",
      code: 429,
    });
  },
});
