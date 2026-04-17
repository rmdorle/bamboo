-- =============================================================================
-- member_agreements
-- A member must record an explicit agreement before any contribution of
-- theirs can reach CONFIRMED state. Enforced at the DB level via a trigger
-- on contributions so the invariant survives any new code path.
-- =============================================================================

CREATE TABLE "member_agreements" (
    "id"                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    "memberId"          UUID         NOT NULL REFERENCES "users"("id")        ON DELETE RESTRICT,
    "groupId"           UUID         NOT NULL REFERENCES "susu_groups"("id")  ON DELETE RESTRICT,
    "agreementVersion"  TEXT         NOT NULL,
    "agreedAt"          TIMESTAMP(3) NOT NULL DEFAULT now(),
    "ipAddress"         TEXT,
    "userAgent"         TEXT,
    "ackNonRefundable"  BOOLEAN      NOT NULL,
    "ackNoWithdrawal"   BOOLEAN      NOT NULL,
    "ackPayoutOnTurn"   BOOLEAN      NOT NULL,

    -- All three checkboxes must be TRUE. A row that misses any of them would
    -- not be a valid acknowledgement — reject at write time.
    CONSTRAINT "member_agreements_all_three_acked"
      CHECK ("ackNonRefundable" AND "ackNoWithdrawal" AND "ackPayoutOnTurn")
);

CREATE UNIQUE INDEX "member_agreements_member_group_version_key"
  ON "member_agreements" ("memberId", "groupId", "agreementVersion");

CREATE INDEX "member_agreements_member_group_idx"
  ON "member_agreements" ("memberId", "groupId");

-- -----------------------------------------------------------------------------
-- Trigger: no contribution can reach 'confirmed' without an agreement row.
-- Fires BEFORE INSERT OR UPDATE on contributions. Independent of which code
-- path tries the transition — the webhook pipeline, the admin confirm action,
-- the poll path, or any future writer.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION require_member_agreement_before_confirm()
RETURNS TRIGGER AS $$
DECLARE
  v_group_id   UUID;
  v_agreements INT;
BEGIN
  -- Only interested when the row lands (or transitions) into 'confirmed'.
  IF NEW."status" <> 'confirmed' THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'confirmed' THEN
    -- Already confirmed — no re-check; the contribution lock trigger handles
    -- whether the update is valid.
    RETURN NEW;
  END IF;

  SELECT r."groupId" INTO v_group_id
    FROM "susu_rounds" r
   WHERE r."id" = NEW."roundId";

  IF v_group_id IS NULL THEN
    RAISE EXCEPTION
      'Contribution references unknown round %', NEW."roundId"
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  SELECT COUNT(*) INTO v_agreements
    FROM "member_agreements" ma
   WHERE ma."memberId" = NEW."contributorId"
     AND ma."groupId"  = v_group_id;

  IF v_agreements = 0 THEN
    RAISE EXCEPTION
      'Member % has not acknowledged the agreement for group %', NEW."contributorId", v_group_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contributions_require_agreement ON "contributions";

-- Run BEFORE the existing lock-on-confirm trigger so the agreement check
-- rejects first. Trigger firing order on the same event follows name order,
-- so prefix this one with 0_ to make it deterministic.
CREATE TRIGGER "0_contributions_require_agreement"
  BEFORE INSERT OR UPDATE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION require_member_agreement_before_confirm();
