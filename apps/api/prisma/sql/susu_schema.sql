-- =============================================================================
-- Bamboo · Digital Susu schema for Liberia
-- PostgreSQL 14+. UUID primary keys, created_at on every table.
-- Status on contributions is strictly { pending, confirmed, paid_out } —
-- no withdrawn state. A trigger locks any row the moment it reaches confirmed.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- gen_random_uuid()

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
CREATE TYPE mobile_money_provider AS ENUM ('mtn', 'orange');
CREATE TYPE kyc_status            AS ENUM ('unverified', 'pending', 'verified', 'rejected');
CREATE TYPE group_frequency       AS ENUM ('weekly', 'biweekly', 'monthly');
CREATE TYPE group_status          AS ENUM ('forming', 'active', 'completed', 'cancelled');
CREATE TYPE member_status         AS ENUM ('active', 'removed');
CREATE TYPE contribution_status   AS ENUM ('pending', 'confirmed', 'paid_out');
--                                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
-- No 'withdrawn' state by design. Confirmed money is locked in the pool
-- until it is paid out to the round recipient.

-- -----------------------------------------------------------------------------
-- users
-- -----------------------------------------------------------------------------
CREATE TABLE users (
    id                     UUID PRIMARY KEY        DEFAULT gen_random_uuid(),
    phone_number           TEXT        NOT NULL UNIQUE
        CONSTRAINT users_phone_e164 CHECK (phone_number ~ '^\+[1-9][0-9]{7,14}$'),
    display_name           TEXT,
    national_id            TEXT UNIQUE,
    mobile_money_provider  mobile_money_provider NOT NULL,
    mobile_money_number    TEXT        NOT NULL,
    kyc_status             kyc_status  NOT NULL    DEFAULT 'unverified',
    kyc_verified_at        TIMESTAMPTZ,
    created_at             TIMESTAMPTZ NOT NULL    DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL    DEFAULT now()
);

CREATE INDEX users_kyc_status_idx ON users (kyc_status);

-- -----------------------------------------------------------------------------
-- susu_groups
-- -----------------------------------------------------------------------------
CREATE TABLE susu_groups (
    id                   UUID PRIMARY KEY        DEFAULT gen_random_uuid(),
    name                 TEXT        NOT NULL,
    admin_id             UUID        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    contribution_amount  NUMERIC(12, 2) NOT NULL
        CONSTRAINT susu_groups_amount_positive CHECK (contribution_amount > 0),
    currency             CHAR(3)     NOT NULL    DEFAULT 'USD'
        CONSTRAINT susu_groups_currency_valid CHECK (currency IN ('USD', 'LRD')),
    frequency            group_frequency NOT NULL,
    total_members        INT         NOT NULL
        CONSTRAINT susu_groups_members_range CHECK (total_members BETWEEN 2 AND 50),
    current_round        INT         NOT NULL    DEFAULT 0
        CONSTRAINT susu_groups_current_round_nonneg CHECK (current_round >= 0),
    status               group_status NOT NULL   DEFAULT 'forming',
    started_at           TIMESTAMPTZ,
    completed_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL    DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL    DEFAULT now(),

    CONSTRAINT susu_groups_current_round_bounded
        CHECK (current_round <= total_members)
);

CREATE INDEX susu_groups_status_idx   ON susu_groups (status);
CREATE INDEX susu_groups_admin_id_idx ON susu_groups (admin_id);

-- -----------------------------------------------------------------------------
-- group_members
-- One row per user per group. Payout position is 1..total_members, unique per group.
-- Tracks paid status per round via a JSONB map { "1": true, "2": false, ... }
-- for O(1) reads without a second join; the authoritative per-round record
-- still lives in `contributions`.
-- -----------------------------------------------------------------------------
CREATE TABLE group_members (
    id                UUID PRIMARY KEY        DEFAULT gen_random_uuid(),
    group_id          UUID        NOT NULL REFERENCES susu_groups(id) ON DELETE CASCADE,
    user_id           UUID        NOT NULL REFERENCES users(id)       ON DELETE RESTRICT,
    payout_position   INT         NOT NULL
        CONSTRAINT group_members_position_positive CHECK (payout_position >= 1),
    status            member_status NOT NULL  DEFAULT 'active',
    paid_status       JSONB       NOT NULL    DEFAULT '{}'::jsonb,
    joined_at         TIMESTAMPTZ NOT NULL    DEFAULT now(),
    removed_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL    DEFAULT now(),

    CONSTRAINT group_members_user_unique      UNIQUE (group_id, user_id),
    CONSTRAINT group_members_position_unique  UNIQUE (group_id, payout_position)
);

CREATE INDEX group_members_user_id_idx ON group_members (user_id);

-- -----------------------------------------------------------------------------
-- susu_rounds
-- One row per round per group. Each round has exactly one recipient.
-- -----------------------------------------------------------------------------
CREATE TABLE susu_rounds (
    id               UUID PRIMARY KEY        DEFAULT gen_random_uuid(),
    group_id         UUID        NOT NULL REFERENCES susu_groups(id) ON DELETE CASCADE,
    round_number     INT         NOT NULL
        CONSTRAINT susu_rounds_number_positive CHECK (round_number >= 1),
    recipient_id     UUID        NOT NULL REFERENCES users(id)       ON DELETE RESTRICT,
    due_date         TIMESTAMPTZ NOT NULL,
    total_expected   NUMERIC(12, 2) NOT NULL,
    total_collected  NUMERIC(12, 2) NOT NULL  DEFAULT 0,
    paid_out_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL     DEFAULT now(),

    CONSTRAINT susu_rounds_unique_round UNIQUE (group_id, round_number)
);

CREATE INDEX susu_rounds_due_date_idx ON susu_rounds (due_date);

-- -----------------------------------------------------------------------------
-- contributions
-- One row per (round × contributor). Status is strictly one of three values.
-- `locked` is set by trigger the moment status becomes 'confirmed'; once locked
-- the row cannot change its amount or contributor, and can only move forward
-- to 'paid_out'.
-- -----------------------------------------------------------------------------
CREATE TABLE contributions (
    id                UUID PRIMARY KEY        DEFAULT gen_random_uuid(),
    round_id          UUID        NOT NULL REFERENCES susu_rounds(id)   ON DELETE RESTRICT,
    contributor_id    UUID        NOT NULL REFERENCES users(id)         ON DELETE RESTRICT,
    group_id          UUID        NOT NULL REFERENCES susu_groups(id)   ON DELETE RESTRICT,
    round_number      INT         NOT NULL,
    amount            NUMERIC(12, 2) NOT NULL
        CONSTRAINT contributions_amount_positive CHECK (amount > 0),
    currency          CHAR(3)     NOT NULL    DEFAULT 'USD',
    status            contribution_status NOT NULL DEFAULT 'pending',
    transaction_ref   TEXT,
    paid_at           TIMESTAMPTZ,
    confirmed_at      TIMESTAMPTZ,
    paid_out_at       TIMESTAMPTZ,
    locked            BOOLEAN     NOT NULL    DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL    DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL    DEFAULT now(),

    CONSTRAINT contributions_unique_per_round
        UNIQUE (round_id, contributor_id)
);

CREATE INDEX contributions_round_id_idx       ON contributions (round_id);
CREATE INDEX contributions_contributor_id_idx ON contributions (contributor_id);
CREATE INDEX contributions_status_idx         ON contributions (status);

-- =============================================================================
-- Triggers
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Generic updated_at touch
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER susu_groups_set_updated_at
    BEFORE UPDATE ON susu_groups
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER contributions_set_updated_at
    BEFORE UPDATE ON contributions
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- Lock contribution on confirmation
-- Fires BEFORE UPDATE so the locked flag and confirmed_at timestamp land in
-- the same row version. Also handles INSERTs that go directly to 'confirmed'.
-- Enforces: a locked row cannot revert status, change amount, or change
-- contributor/round — it can only move forward to 'paid_out'.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lock_contribution_on_confirm()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'confirmed' THEN
            NEW.locked       := TRUE;
            NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE path
    IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'confirmed' THEN
        NEW.locked       := TRUE;
        NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
    END IF;

    IF OLD.locked AND NOT NEW.locked THEN
        RAISE EXCEPTION
            'Contribution % is locked and cannot be unlocked', OLD.id
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.locked THEN
        IF NEW.amount         IS DISTINCT FROM OLD.amount
           OR NEW.contributor_id IS DISTINCT FROM OLD.contributor_id
           OR NEW.round_id    IS DISTINCT FROM OLD.round_id THEN
            RAISE EXCEPTION
                'Locked contribution % cannot change amount, contributor, or round', OLD.id
                USING ERRCODE = 'check_violation';
        END IF;

        IF OLD.status = 'confirmed' AND NEW.status NOT IN ('confirmed', 'paid_out') THEN
            RAISE EXCEPTION
                'Locked contribution % can only progress to paid_out (got %)', OLD.id, NEW.status
                USING ERRCODE = 'check_violation';
        END IF;

        IF OLD.status = 'paid_out' AND NEW.status <> 'paid_out' THEN
            RAISE EXCEPTION
                'Contribution % has already been paid out; status is terminal', OLD.id
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER contributions_lock_on_confirm
    BEFORE INSERT OR UPDATE ON contributions
    FOR EACH ROW EXECUTE FUNCTION lock_contribution_on_confirm();
