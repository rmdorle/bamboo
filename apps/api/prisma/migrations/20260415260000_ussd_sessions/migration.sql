-- USSD session audit log. Live state is in Redis; this is the persisted trail.

CREATE TABLE "ussd_sessions" (
    "id"           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "sessionId"    TEXT         NOT NULL UNIQUE,
    "phoneNumber"  TEXT         NOT NULL,
    "userId"       UUID         REFERENCES "users"("id") ON DELETE SET NULL,
    "serviceCode"  TEXT,
    "menuPath"     TEXT[]       NOT NULL DEFAULT ARRAY[]::TEXT[],
    "lastInput"    TEXT,
    "endedAt"      TIMESTAMP(3),
    "endedReason"  TEXT,
    "startedAt"    TIMESTAMP(3) NOT NULL DEFAULT now(),
    "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT now()
);

CREATE INDEX "ussd_sessions_phoneNumber_startedAt_idx"
  ON "ussd_sessions" ("phoneNumber", "startedAt");
CREATE INDEX "ussd_sessions_userId_idx" ON "ussd_sessions" ("userId");
