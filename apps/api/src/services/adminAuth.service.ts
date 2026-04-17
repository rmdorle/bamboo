import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AdminRole, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export const ADMIN_TOKEN_AUDIENCE = "bamboo-admin";
const ADMIN_TOKEN_TTL = "8h";

export class AdminAuthError extends Error {
  constructor(
    message: string,
    public code: "bad_credentials" | "disabled" | "not_configured",
  ) {
    super(message);
    this.name = "AdminAuthError";
  }
}

export interface AdminJwtPayload {
  id: string;
  email: string;
  role: AdminRole;
}

function requireSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new AdminAuthError("JWT_SECRET not configured", "not_configured");
  return s;
}

/**
 * Verify an admin login. Admins never authenticate via phone OTP — they have
 * email + password (bcrypt-hashed). Returns a JWT with audience
 * `bamboo-admin`, which the regular user middleware refuses to accept.
 */
export async function loginAdmin(
  email: string,
  password: string,
): Promise<{ token: string; admin: AdminJwtPayload }> {
  const row = await prisma.adminUser.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (!row || row.disabledAt) {
    // Same error for both so attackers can't probe which emails exist.
    throw new AdminAuthError("Invalid email or password", "bad_credentials");
  }
  const ok = await bcrypt.compare(password, row.passwordHash);
  if (!ok) throw new AdminAuthError("Invalid email or password", "bad_credentials");

  await prisma.adminUser.update({
    where: { id: row.id },
    data: { lastLoginAt: new Date() },
  });

  const payload: AdminJwtPayload = { id: row.id, email: row.email, role: row.role };
  const token = jwt.sign(payload, requireSecret(), {
    audience: ADMIN_TOKEN_AUDIENCE,
    expiresIn: ADMIN_TOKEN_TTL,
  });
  return { token, admin: payload };
}

/**
 * Create an admin account. Only called from the CLI/seed script — there is
 * deliberately no HTTP endpoint that creates admins.
 */
export async function createAdmin(input: {
  email: string;
  name: string;
  role: AdminRole;
  password: string;
}) {
  const hash = await bcrypt.hash(input.password, 10);
  return prisma.adminUser.create({
    data: {
      email: input.email.toLowerCase().trim(),
      name: input.name,
      role: input.role,
      passwordHash: hash,
    },
  });
}

/**
 * Append a row to admin_audit_log. Every admin action must call this so the
 * staff trail is complete and separate from user audit_logs.
 */
export async function writeAdminAudit(params: {
  adminId: string;
  action: string;
  targetType: string;
  targetId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonValue;
}) {
  await prisma.adminAuditLog.create({
    data: {
      adminId: params.adminId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      metadata: params.metadata ?? {},
    },
  });
}
