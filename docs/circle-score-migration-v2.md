# Circle Score — Sub-phase 3C Migration Guide

**Applies to:** Production deployment of Sub-phase 3B (exit classifier) + 3C (historical re-classification).  
**Run order:** Migrations → Prisma generate → reclassify → backfill.  
**Estimated downtime:** None (all changes are backward-compatible; scripts run offline).

---

## Pre-flight checklist

- [ ] All unit tests pass: `pnpm -C apps/api test`
- [ ] Prisma schema is in sync with the target DB schema: `npx prisma migrate status`
- [ ] A full database backup has been taken
- [ ] You have noted the current timestamp for use in the ROLLBACK section if needed

---

## Step 1 — Apply DB migrations

```bash
cd apps/api
npx prisma migrate deploy
```

Expected output:

```
Applying migration `20260417200000_exit_classification`
Applying migration `20260417200001_exit_classification_check`
All migrations have been successfully applied.
```

**What these migrations add:**

| Migration | Changes |
|-----------|---------|
| `20260417200000_exit_classification` | Adds `post_payout_warning` / `post_payout_drift` to `MemberExitType` enum; creates `CommunicationType` enum + `communication_events` table; adds 4 columns to `group_members` (`exitClassifiedAt`, `exitClassifiedBy`, `exitPenaltyApplied`, `exitPenaltyReversibleUntil`) |
| `20260417200001_exit_classification_check` | Relaxes `group_members_exit_consistency` CHECK to allow active members to hold warning/drift/ghost exit types (post-payout accumulation path). Runs in a separate transaction because PostgreSQL cannot reference newly-added enum values in the same transaction that `ADD VALUE`'d them. |

---

## Step 2 — Regenerate Prisma client

```bash
cd apps/api
npx prisma generate
```

Deploy the updated API binary.

---

## Step 3 — Dry run: re-classify historical exits

This script re-runs the exit classifier over all `GroupMember` rows that already have an `exitType` set.

```bash
cd apps/api
npx tsx src/scripts/reclassify-historical-exits.ts
```

Review the dry-run output:
- Distribution table (old → new exit type)
- Random sample rows
- Any rows where `|Δpenalty| > 200` — review these manually

When satisfied:

```bash
npx tsx src/scripts/reclassify-historical-exits.ts --execute
```

Expected: each affected member's `exitType`, `exitPenaltyApplied`, and `exitPenaltyReversibleUntil` are updated; a `ScoreEvent` + `AuditLog` row is written for each change.

---

## Step 4 — Dry run: Circle Score backfill

This script recomputes every user's Circle Score so the new exit-classification penalties are reflected immediately, rather than waiting for the next organic recompute.

Before touching any user's score it writes a **pre-backfill sentinel snapshot** (`inputsHash = 'pre_backfill_<ISO-timestamp>'`) so the prior state is fully recoverable.

```bash
cd apps/api
npx tsx src/scripts/backfillCircleScores.ts
```

Review:
- Sample rows showing `from → to` score
- Any `|Δ| > 200` rows — listed individually, review manually
- Time and DB-load estimates

When satisfied:

```bash
npx tsx src/scripts/backfillCircleScores.ts --execute
```

Flags:
| Flag | Effect |
|------|--------|
| (none) | Dry run — nothing written |
| `--execute` | Persist all score changes |
| `--force` | Bypass snapshot cache (forces recompute even for unchanged inputs) |
| `--verbose` | Print every user, including Δ=0 |
| `--limit N` | Cap at N users (smoke-test mode) |

---

## Post-run verification

```sql
-- Confirm all users have a current snapshot
SELECT COUNT(*) FROM score_snapshots
WHERE "inputsHash" NOT LIKE 'pre_backfill_%'
  AND "computedAt" > NOW() - INTERVAL '2 hours';

-- Confirm pre-backfill sentinels were written
SELECT COUNT(*) FROM score_snapshots
WHERE "inputsHash" LIKE 'pre_backfill_%';

-- Sample score distribution
SELECT
  CASE
    WHEN "currentScore" >= 850 THEN 'platinum'
    WHEN "currentScore" >= 700 THEN 'gold'
    WHEN "currentScore" >= 500 THEN 'silver'
    ELSE 'bronze'
  END AS tier,
  COUNT(*) AS users,
  AVG("currentScore")::int AS avg_score
FROM users
WHERE "suspendedAt" IS NULL
GROUP BY 1
ORDER BY avg_score DESC;

-- Confirm exit classification columns are populated
SELECT "exitType", COUNT(*) FROM group_members
WHERE "exitClassifiedAt" IS NOT NULL
GROUP BY "exitType"
ORDER BY 2 DESC;
```

---

## ROLLBACK

### Rollback Step 4 (backfill scores)

The pre-backfill sentinel snapshots contain each user's score immediately before the backfill ran.

```sql
-- Restore User.currentScore from pre-backfill sentinels
-- (run inside a transaction; verify the SELECT looks correct before UPDATE)

BEGIN;

-- Preview
SELECT u.id, u."currentScore" AS current, s.score AS restore_to
FROM users u
JOIN score_snapshots s ON s."userId" = u.id
WHERE s."inputsHash" LIKE 'pre_backfill_%'
ORDER BY u.id
LIMIT 20;

-- Restore
UPDATE users u
SET "currentScore" = s.score
FROM score_snapshots s
WHERE s."userId" = u.id
  AND s."inputsHash" LIKE 'pre_backfill_%';

-- Remove all post-backfill snapshots (keeps pre-backfill sentinels and older ones)
-- ONLY run if you want to remove the new snapshots entirely
-- DELETE FROM score_snapshots WHERE "inputsHash" NOT LIKE 'pre_backfill_%' AND "computedAt" > '<backfill_start_timestamp>';

-- Remove ScoreEvents written during the backfill
-- DELETE FROM score_events WHERE reason = 'Phase 3C backfill' AND "createdAt" > '<backfill_start_timestamp>';

COMMIT;
```

### Rollback Step 3 (re-classify historical exits)

Each reclassification writes an `AuditLog` row with `action = 'exit.classified'` and a `ScoreEvent` in the `commitment` bucket. The previous state is in the `metadata.previousExitType` and `metadata.previousPenalty` fields.

```sql
-- Find all members reclassified by the script
SELECT
  al."entityId" AS member_id,
  al.metadata->>'previousExitType' AS was,
  al.metadata->>'newExitType'      AS is_now,
  al.metadata->>'previousPenalty'  AS prev_penalty,
  al.metadata->>'newPenalty'       AS new_penalty
FROM audit_logs al
WHERE al.action = 'exit.classified'
  AND al."createdAt" > '<reclassify_run_timestamp>'
ORDER BY al."createdAt";

-- Manual reversal for a specific member (example):
UPDATE group_members
SET
  "exitType"                  = '<previous_exit_type>',
  "exitPenaltyApplied"        = <previous_penalty>,
  "exitPenaltyReversibleUntil" = NULL,
  "exitClassifiedAt"          = NOW()
WHERE id = '<member_id>';
```

### Rollback Step 1 (schema migrations)

Schema rollbacks in production are destructive. Recommended approach:

1. Restore from pre-migration DB backup.

If a backup is not available and you need to revert the schema manually:

```sql
-- Remove new columns (data loss — only if the backfill has not run or was rolled back)
ALTER TABLE group_members
  DROP COLUMN IF EXISTS "exitClassifiedAt",
  DROP COLUMN IF EXISTS "exitClassifiedBy",
  DROP COLUMN IF EXISTS "exitPenaltyApplied",
  DROP COLUMN IF EXISTS "exitPenaltyReversibleUntil";

DROP TABLE IF EXISTS communication_events;
DROP TYPE IF EXISTS "CommunicationType";

-- Re-apply the original CHECK constraint
ALTER TABLE group_members
  DROP CONSTRAINT IF EXISTS "group_members_exit_consistency";

ALTER TABLE group_members
  ADD CONSTRAINT "group_members_exit_consistency"
    CHECK (
      ("status" = 'active' AND "exitType" IS NULL)
      OR "status" = 'removed'
    );

-- NOTE: Enum values (post_payout_warning, post_payout_drift) cannot be dropped
-- in PostgreSQL without recreating the entire type. Removing them is only safe
-- if no rows reference them. Prefer restoring from backup.
```

Then mark the migrations as rolled back in Prisma:

```bash
npx prisma migrate resolve --rolled-back 20260417200001_exit_classification_check
npx prisma migrate resolve --rolled-back 20260417200000_exit_classification
```
