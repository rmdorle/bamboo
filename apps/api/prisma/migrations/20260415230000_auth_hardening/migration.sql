-- Auth hardening: hashed OTP attempts + refresh tokens

CREATE TABLE "otp_attempts" (
    "id"           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "phoneNumber"  TEXT         NOT NULL,
    "otpHash"      TEXT         NOT NULL,
    "expiresAt"    TIMESTAMP(3) NOT NULL,
    "attempts"     INTEGER      NOT NULL DEFAULT 0,
    "consumedAt"   TIMESTAMP(3),
    "lockedUntil"  TIMESTAMP(3),
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX "otp_attempts_phoneNumber_createdAt_idx"
  ON "otp_attempts" ("phoneNumber", "createdAt");

CREATE TABLE "refresh_tokens" (
    "id"          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId"      UUID         NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "tokenHash"   TEXT         NOT NULL UNIQUE,
    "deviceId"    TEXT         NOT NULL,
    "issuedAt"    TIMESTAMP(3) NOT NULL DEFAULT now(),
    "expiresAt"   TIMESTAMP(3) NOT NULL,
    "revoked"     BOOLEAN      NOT NULL DEFAULT FALSE,
    "revokedAt"   TIMESTAMP(3),
    "lastUsedAt"  TIMESTAMP(3)
);

CREATE INDEX "refresh_tokens_userId_idx"   ON "refresh_tokens" ("userId");
CREATE INDEX "refresh_tokens_deviceId_idx" ON "refresh_tokens" ("deviceId");
