import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export interface JwtPayload {
  id: string;
  phoneNumber: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header", code: 401 });
    return;
  }

  const token = header.slice(7).trim();
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({ error: "JWT_SECRET not configured", code: 500 });
    return;
  }

  try {
    const decoded = jwt.verify(token, secret, { audience: "bamboo-app" }) as JwtPayload;
    if (!decoded.id || !decoded.phoneNumber) {
      res.status(401).json({ error: "Invalid token payload", code: 401 });
      return;
    }
    req.user = { id: decoded.id, phoneNumber: decoded.phoneNumber };
    next();
  } catch (err) {
    const name = (err as Error).name;
    if (name === "TokenExpiredError") {
      res.status(401).json({ error: "Access token expired", code: 401, reason: "expired" });
      return;
    }
    res.status(401).json({ error: "Invalid or expired token", code: 401 });
  }
}
