-- =============================================================================
-- KYC verification
-- - kyc_submissions: append history of every submission + review
-- - User.kyc_status / kyc_verified_at / is_kyc_reviewer columns
-- - Partial unique index prevents duplicate OPEN submissions for the same
--   national id (rejected submissions don't block a clean resubmission)
-- - DB trigger blocks creation of susu_groups, group_members, or
--   contributions for users whose kyc_status != 'verified'
-- =============================================================================

-- ---- Enums -----------------------------------------------------------------

CREATE TYPE "KycStatus"            AS ENUM ('unverified', 'pending', 'verified', 'rejected');
CREATE TYPE "KycIdType"            AS ENUM ('national_id', 'voter_card', 'passport');
CREATE TYPE "KycSubmissionStatus"  AS ENUM ('pending', 'approved', 'rejected');

-- ---- User columns ----------------------------------------------------------

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "kycStatus"      "KycStatus" NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS "kycVerifiedAt"  TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "isKycReviewer"  BOOLEAN     NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS "users_kycStatus_idx" ON "users" ("kycStatus");

-- ---- kyc_submissions -------------------------------------------------------

CREATE TABLE "kyc_submissions" (
    "id"                UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
    "userId"            UUID                  NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
    "nationalIdNumber"  TEXT                  NOT NULL,
    "idType"            "KycIdType"           NOT NULL,
    "frontImageUrl"     TEXT                  NOT NULL,
    "selfieUrl"         TEXT                  NOT NULL,
    "status"            "KycSubmissionStatus" NOT NULL DEFAULT 'pending',
    "reviewerId"        UUID                  REFERENCES "users"("id") ON DELETE SET NULL,
    "reviewedAt"        TIMESTAMP(3),
    "rejectionReason"   TEXT,
    "submittedAt"       TIMESTAMP(3)          NOT NULL DEFAULT now(),
    "createdAt"         TIMESTAMP(3)          NOT NULL DEFAULT now(),

    CONSTRAINT "kyc_submissions_rejection_reason_when_rejected"
      CHECK (
        ("status" <> 'rejected') OR ("rejectionReason" IS NOT NULL AND char_length("rejectionReason") >= 4)
      )
);

CREATE INDEX "kyc_submissions_userId_idx"           ON "kyc_submissions" ("userId");
CREATE INDEX "kyc_submissions_status_idx"           ON "kyc_submissions" ("status");
CREATE INDEX "kyc_submissions_nationalIdNumber_idx" ON "kyc_submissions" ("nationalIdNumber");

-- Prevent duplicate submissions for the same national id number while one is
-- already pending or approved. A rejected submission can be resubmitted.
CREATE UNIQUE INDEX "kyc_submissions_open_nationalId_unique"
  ON "kyc_submissions" ("nationalIdNumber")
  WHERE "status" IN ('pending', 'approved');

-- A single user cannot have two open submissions at once either.
CREATE UNIQUE INDEX "kyc_submissions_open_user_unique"
  ON "kyc_submissions" ("userId")
  WHERE "status" IN ('pending', 'approved');

-- ---- KYC enforcement trigger ----------------------------------------------
-- Blocks any attempt to create a susu_group (as admin), a group_members row,
-- or a contribution for a user whose kyc_status is not 'verified'. This is
-- the "no user touches money without approved KYC" invariant at DB level.
-- --------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION require_kyc_verified(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_status "KycStatus";
BEGIN
  SELECT "kycStatus" INTO v_status FROM "users" WHERE "id" = p_user_id;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'User % not found', p_user_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_status <> 'verified' THEN
    RAISE EXCEPTION
      'KYC not approved for user % (status=%). Complete verification first.',
      p_user_id, v_status
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION enforce_kyc_on_group()    RETURNS TRIGGER AS $$
BEGIN PERFORM require_kyc_verified(NEW."adminId");  RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION enforce_kyc_on_member()   RETURNS TRIGGER AS $$
BEGIN PERFORM require_kyc_verified(NEW."userId");   RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION enforce_kyc_on_contrib()  RETURNS TRIGGER AS $$
BEGIN PERFORM require_kyc_verified(NEW."contributorId"); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS susu_groups_require_kyc   ON "susu_groups";
DROP TRIGGER IF EXISTS group_members_require_kyc ON "group_members";
DROP TRIGGER IF EXISTS contributions_require_kyc ON "contributions";

CREATE TRIGGER "0_susu_groups_require_kyc"
  BEFORE INSERT ON "susu_groups"
  FOR EACH ROW EXECUTE FUNCTION enforce_kyc_on_group();

CREATE TRIGGER "0_group_members_require_kyc"
  BEFORE INSERT ON "group_members"
  FOR EACH ROW EXECUTE FUNCTION enforce_kyc_on_member();

CREATE TRIGGER "0_contributions_require_kyc"
  BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION enforce_kyc_on_contrib();
