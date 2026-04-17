import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { AdminRole } from "@prisma/client";
import {
  ADMIN_TOKEN_AUDIENCE,
  type AdminJwtPayload,
  writeAdminAudit,
} from "../services/adminAuth.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      admin?: AdminJwtPayload;
    }
  }
}

/**
 * Authenticate an admin JWT. Rejects regular-user tokens because their
 * audience claim is `bamboo-app`, not `bamboo-admin`.
 */
export function authenticateAdmin(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Admin authentication required", code: 401 });
    return;
  }
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: "JWT_SECRET not configured", code: 500 });
    return;
  }
  try {
    const decoded = jwt.verify(header.slice(7).trim(), secret, {
      audience: ADMIN_TOKEN_AUDIENCE,
    }) as AdminJwtPayload;
    if (!decoded.id || !decoded.role) {
      res.status(401).json({ error: "Invalid admin token payload", code: 401 });
      return;
    }
    req.admin = decoded;
    next();
  } catch (err) {
    const name = (err as Error).name;
    if (name === "TokenExpiredError") {
      res.status(401).json({ error: "Admin token expired", code: 401, reason: "expired" });
      return;
    }
    res.status(401).json({ error: "Invalid admin token", code: 401 });
  }
}

/**
 * Restrict a route to a specific admin role. Pass `["super_admin"]` for
 * group/user/financial endpoints; pass `["reviewer", "super_admin"]` for
 * KYC endpoints.
 */
export function requireAdminRole(roles: AdminRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.admin) {
      res.status(401).json({ error: "Admin authentication required", code: 401 });
      return;
    }
    if (!roles.includes(req.admin.role)) {
      res.status(403).json({
        error: `Role ${req.admin.role} is not permitted for this action`,
        code: 403,
      });
      return;
    }
    next();
  };
}

/**
 * 100 requests per hour per admin id (falling back to IP if the token
 * hasn't been verified yet — which shouldn't happen because
 * authenticateAdmin runs first, but keeps the login endpoint limited too).
 */
export const adminRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => {
    if (req.admin?.id) return `admin:${req.admin.id}`;
    return `ip:${ipKeyGenerator(req.ip ?? "unknown", 64)}`;
  },
  handler: (_req, res) => {
    res.status(429).json({ error: "Too many admin requests; try later.", code: 429 });
  },
});

/**
 * Convenience wrapper: run the handler and auto-write an admin_audit_log row
 * afterwards with the typed shape the spec requires.
 */
export function audited(params: {
  action: string;
  targetType: string;
  targetIdFrom: (req: Request, res: Response) => string | string[] | undefined;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.on("finish", () => {
      const admin = req.admin;
      if (!admin) return;
      if (res.statusCode >= 400) return;
      const xff = req.headers["x-forwarded-for"];
      const rawIp = Array.isArray(xff) ? xff[0] : xff;
      const ipAddress =
        (typeof rawIp === "string" && rawIp.length > 0
          ? rawIp.split(",")[0]?.trim()
          : req.ip) ?? null;
      const rawTarget = params.targetIdFrom(req, res);
      const targetId = Array.isArray(rawTarget) ? rawTarget[0] ?? "*" : rawTarget ?? "*";
      void writeAdminAudit({
        adminId: admin.id,
        action: params.action,
        targetType: params.targetType,
        targetId,
        ipAddress,
        userAgent: req.headers["user-agent"] ?? null,
        metadata: { method: req.method, path: req.originalUrl, status: res.statusCode },
      });
    });
    next();
  };
}
