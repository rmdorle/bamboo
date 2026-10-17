import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import { sendSMS } from "./sms.service.js";

// Auth events use `null` for pre-login actions (OTP send/verify failures)
// since no user session exists yet. `audit_logs.actorId` is nullable.

// ---- Tunables --------------------------------------------------------------

const OTP_TTL_MIN = 10;
const OTP_TTL_MS = OTP_TTL_MIN * 60 * 1000;
const OTP_MAX_ATTEMPTS = 3;
const OTP_LOCKOUT_MIN = 30;
const OTP_LOCKOUT_MS = OTP_LOCKOUT_MIN * 60 * 1000;
const BCRYPT_ROUNDS = 10;

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL_DAYS = 30;
const REFRESH_TOKEN_TTL_MS = REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

// ---- Errors ----------------------------------------------------------------

export class AuthError extends Error {
  constructor(
    message: string,
    public code:
      | "locked"
      | "expired"
      | "invalid_otp"
      | "no_active_otp"
      | "too_many_attempts"
      | "refresh_invalid"
      | "refresh_revoked"
      | "refresh_expired"
      | "suspended"
      | "jwt_not_configured",
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

// ---- Audit helper ----------------------------------------------------------

async function auditAuth(
  action: string,
  phoneNumber: string,
  actorId: string | null,
  metadata: Record<string, unknown> = {},
) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: actorId ?? null,
        action,
        entityType: "AuthEvent",
        entityId: phoneNumber,
        metadata: {
          phoneNumber,
          timestamp: new Date().toISOString(),
          ...metadata,
        },
      },
    });
  } catch (err) {
    console.error("[auth audit] failed:", (err as Error).message);
  }
}

// ---- OTP lifecycle ---------------------------------------------------------

function generate6DigitOtp(): string {
  // Uniform over [0, 1_000_000). crypto.randomInt avoids modulo bias.
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * Issue a fresh OTP. Invalidates any still-active OTP for the same phone so
 * only the most recent challenge is acceptable.
 *
 * Returns void so the calling HTTP handler never leaks whether a phone number
 * is registered. The SMS is the only side channel.
 */
export async function sendOTP(phoneNumber: string): Promise<void> {
  // If there is an active lockout, don't send a new OTP.
  const active = await prisma.otpAttempt.findFirst({
    where: { phoneNumber, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (active?.lockedUntil && active.lockedUntil.getTime() > Date.now()) {
    const retry = Math.ceil((active.lockedUntil.getTime() - Date.now()) / 1000);
    await auditAuth("auth.otp_send_blocked_locked", phoneNumber, null, { retryAfterSeconds: retry });
    throw new AuthError(
      "Too many attempts. Try again later.",
      "locked",
      retry,
    );
  }

  const otp = generate6DigitOtp();
  const otpHash = await bcrypt.hash(otp, BCRYPT_ROUNDS);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  // Consume (mark consumed) any prior active challenges so only the newest row wins.
  await prisma.otpAttempt.updateMany({
    where: { phoneNumber, consumedAt: null },
    data: { consumedAt: new Date() },
  });

  await prisma.otpAttempt.create({
    data: { phoneNumber, otpHash, expiresAt },
  });

  await sendSMS(
    phoneNumber,
    `Your Bamboo verification code is ${otp}. It expires in ${OTP_TTL_MIN} minutes. Never share this code.`,
  );

  await auditAuth("auth.otp_sent", phoneNumber, null, { ttlMin: OTP_TTL_MIN });
}

/**
 * Verify an OTP. Returns success on match + mark consumed. On mismatch the
 * attempts counter increments; after 3 attempts the row is locked for 30
 * minutes and further verification attempts are rejected.
 */
export async function verifyOTP(phoneNumber: string, code: string): Promise<void> {
  const active = await prisma.otpAttempt.findFirst({
    where: { phoneNumber, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!active) {
    await auditAuth("auth.otp_verify_no_active", phoneNumber, null);
    throw new AuthError("No active verification code for this phone", "no_active_otp");
  }

  if (active.lockedUntil && active.lockedUntil.getTime() > Date.now()) {
    const retry = Math.ceil((active.lockedUntil.getTime() - Date.now()) / 1000);
    await auditAuth("auth.otp_verify_locked", phoneNumber, null, { retryAfterSeconds: retry });
    throw new AuthError("Too many attempts. Try again later.", "locked", retry);
  }

  if (active.expiresAt.getTime() < Date.now()) {
    await prisma.otpAttempt.update({
      where: { id: active.id },
      data: { consumedAt: new Date() },
    });
    await auditAuth("auth.otp_verify_expired", phoneNumber, null);
    throw new AuthError("Verification code has expired", "expired");
  }

  const matches = await bcrypt.compare(code, active.otpHash);
  if (!matches) {
    const attempts = active.attempts + 1;
    const shouldLock = attempts >= OTP_MAX_ATTEMPTS;
    await prisma.otpAttempt.update({
      where: { id: active.id },
      data: {
        attempts,
        lockedUntil: shouldLock ? new Date(Date.now() + OTP_LOCKOUT_MS) : null,
        consumedAt: shouldLock ? new Date() : null,
      },
    });

    if (shouldLock) {
      await auditAuth("auth.otp_lockout", phoneNumber, null, {
        attempts,
        lockoutMinutes: OTP_LOCKOUT_MIN,
      });
      throw new AuthError(
        "Too many attempts. Try again in 30 minutes.",
        "too_many_attempts",
        OTP_LOCKOUT_MS / 1000,
      );
    }

    await auditAuth("auth.otp_verify_bad", phoneNumber, null, {
      attempts,
      remaining: OTP_MAX_ATTEMPTS - attempts,
    });
    throw new AuthError("Invalid verification code", "invalid_otp");
  }

  await prisma.otpAttempt.update({
    where: { id: active.id },
    data: { consumedAt: new Date(), attempts: active.attempts + 1 },
  });
}

// ---- Users -----------------------------------------------------------------

export async function findOrCreateUser(phoneNumber: string) {
  const existing = await prisma.user.findUnique({ where: { phoneNumber } });
  if (existing) return { user: existing, isNew: false };
  const user = await prisma.user.create({ data: { phoneNumber } });
  return { user, isNew: true };
}

// ---- JWT issuance ----------------------------------------------------------

export interface AccessTokenPayload {
  id: string;
  phoneNumber: string;
}

function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new AuthError("JWT_SECRET not configured", "jwt_not_configured");
  }
  return secret;
}

export function createAccessToken(userId: string, phoneNumber: string): string {
  return jwt.sign({ id: userId, phoneNumber }, requireJwtSecret(), {
    expiresIn: ACCESS_TOKEN_TTL,
    audience: "bamboo-app",
  });
}

/**
 * Create a refresh token bound to a device. The DB stores only the bcrypt
 * hash, not the plaintext — if the `refresh_tokens` table leaks, an attacker
 * still can't present a usable token.
 *
 * The token itself is the row id joined with the random secret, separated by
 * a dot, so we can fetch the row directly by id instead of scanning.
 */
export async function createRefreshToken(params: {
  userId: string;
  deviceId: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const secret = crypto.randomBytes(48).toString("base64url");
  const tokenHash = await bcrypt.hash(secret, BCRYPT_ROUNDS);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  const row = await prisma.refreshToken.create({
    data: {
      userId: params.userId,
      tokenHash,
      deviceId: params.deviceId,
      expiresAt,
    },
  });

  return { token: `${row.id}.${secret}`, expiresAt };
}

/**
 * Rotate a refresh token: validate the presented one, revoke it, and issue a
 * fresh (access, refresh) pair. Prevents replay of a captured refresh token
 * because each one is single-use.
 */
export async function rotateRefreshToken(presented: string) {
  const parsed = parseRefreshToken(presented);
  const row = await prisma.refreshToken.findUnique({ where: { id: parsed.id } });

  if (!row) throw new AuthError("Refresh token not recognized", "refresh_invalid");
  if (row.revoked) throw new AuthError("Refresh token has been revoked", "refresh_revoked");
  if (row.expiresAt.getTime() < Date.now()) {
    throw new AuthError("Refresh token expired", "refresh_expired");
  }

  const ok = await bcrypt.compare(parsed.secret, row.tokenHash);
  if (!ok) throw new AuthError("Refresh token did not verify", "refresh_invalid");

  // Rotate: revoke the old, mint a new pair bound to the same device.
  await prisma.refreshToken.update({
    where: { id: row.id },
    data: { revoked: true, revokedAt: new Date(), lastUsedAt: new Date() },
  });

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user) throw new AuthError("User not found", "refresh_invalid");
  if (user.suspendedAt) {
    await auditAuth("auth.refresh_blocked_suspended", user.phoneNumber, user.id, { deviceId: row.deviceId });
    throw new AuthError("This account is suspended", "suspended");
  }

  const accessToken = createAccessToken(user.id, user.phoneNumber);
  const refresh = await createRefreshToken({ userId: user.id, deviceId: row.deviceId });

  await auditAuth("auth.refresh_rotated", user.phoneNumber, user.id, {
    deviceId: row.deviceId,
  });

  return {
    accessToken,
    refreshToken: refresh.token,
    refreshExpiresAt: refresh.expiresAt,
    user,
  };
}

export async function revokeRefreshToken(presented: string): Promise<void> {
  const parsed = parseRefreshToken(presented);
  const row = await prisma.refreshToken.findUnique({ where: { id: parsed.id } });
  if (!row || row.revoked) return;

  const ok = await bcrypt.compare(parsed.secret, row.tokenHash);
  if (!ok) throw new AuthError("Refresh token did not verify", "refresh_invalid");

  await prisma.refreshToken.update({
    where: { id: row.id },
    data: { revoked: true, revokedAt: new Date() },
  });

  const user = await prisma.user.findUnique({
    where: { id: row.userId },
    select: { phoneNumber: true },
  });
  await auditAuth("auth.logout", user?.phoneNumber ?? "unknown", row.userId, {
    deviceId: row.deviceId,
  });
}

export async function revokeAllForUser(userId: string): Promise<number> {
  const { count } = await prisma.refreshToken.updateMany({
    where: { userId, revoked: false },
    data: { revoked: true, revokedAt: new Date() },
  });
  return count;
}

function parseRefreshToken(token: string): { id: string; secret: string } {
  const [id, secret] = token.split(".");
  if (!id || !secret || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new AuthError("Malformed refresh token", "refresh_invalid");
  }
  return { id, secret };
}

// ---- Login flow (used by routes) -------------------------------------------

export async function loginAfterOtp(params: {
  phoneNumber: string;
  deviceId: string;
}): Promise<{
  user: { id: string; phoneNumber: string; displayName: string | null };
  isNew: boolean;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}> {
  const { user, isNew } = await findOrCreateUser(params.phoneNumber);
  // Suspension revokes refresh tokens; without this check a fresh OTP would
  // simply log the suspended user back in.
  if (user.suspendedAt) {
    await auditAuth("auth.login_blocked_suspended", user.phoneNumber, user.id, { deviceId: params.deviceId });
    throw new AuthError("This account is suspended", "suspended");
  }
  const accessToken = createAccessToken(user.id, user.phoneNumber);
  const refresh = await createRefreshToken({
    userId: user.id,
    deviceId: params.deviceId,
  });

  await auditAuth("auth.login_success", user.phoneNumber, user.id, {
    deviceId: params.deviceId,
    isNew,
  });

  return {
    user: { id: user.id, phoneNumber: user.phoneNumber, displayName: user.displayName },
    isNew,
    accessToken,
    refreshToken: refresh.token,
    refreshExpiresAt: refresh.expiresAt,
  };
}

// ---- Legacy export (single-token createSession) ----------------------------
// Kept so existing callers/tests keep compiling. Uses the same JWT signer.
export function createSession(userId: string, phoneNumber: string): string {
  return createAccessToken(userId, phoneNumber);
}
