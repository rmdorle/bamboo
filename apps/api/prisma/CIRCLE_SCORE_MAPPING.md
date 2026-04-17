# Circle Score — Schema Mapping & Migration Plan

Phase 1 is applied. Migration: `20260416180000_circle_score`.

---

## 1. Vocabulary mapping (spec → Bamboo)

The Circle Score spec uses new vocabulary. To avoid churning the existing Bamboo
codebase, we keep the old names in the schema and map semantically at the
scoring-service layer.

| Spec term          | Bamboo name (kept)        | Notes                                                                    |
|--------------------|---------------------------|--------------------------------------------------------------------------|
| `Circle`           | `SusuGroup`               | No rename. `SusuGroup.recurring = true` → `CONTINUOUS` mode.             |
| `CircleMember`     | `GroupMember`             | No rename.                                                               |
| `Payment`          | `Contribution`            | No rename. Scoring caches added: `latenessRatio`, `cureTimeHours`.       |
| `Round`            | `SusuRound`               | Reused. One `SusuRound` = one recipient. "Full round" (all members paid) is derived from `SusuRound` rows at the service layer, no new model. |
| `KycLevel L0–L4`   | derived from `KycStatus`  | See §2.                                                                  |
| `FINITE` mode      | `SusuGroup.recurring = false` | Derived.                                                              |
| `CONTINUOUS` mode  | `SusuGroup.recurring = true` with `durationMonths` | Derived.                                           |
| `User.email`       | *(not stored)*            | Bamboo is phone-first. Email is out of scope until a profile expansion requires it. |

## 2. `kycStatus` → `kycLevel` derivation

Computed at read time in the scoring service — not stored.

| Existing `KycStatus` | Derived `KycLevel` | Verification bucket contribution |
|----------------------|--------------------|----------------------------------|
| `unverified`         | L1                 | 20%  (phone is SMS-verified at signup) |
| `pending`            | L1                 | 20%  (submission in review)      |
| `verified`           | L2                 | 40%  (gov ID approved)           |
| `rejected`           | L1                 | 20%                              |

**Not reachable yet**: L3 (bank verified) and L4 (address + liveness). These
return 0% additional contribution until the underlying integrations ship.
The scoring service exposes a `kycLevel(user)` helper so the mapping changes
in exactly one place when we add Plaid / address / liveness.

## 3. Style conventions vs. the spec

The spec uses SCREAMING_SNAKE_CASE for enum values (e.g. `WEEKLY`,
`CLEAN_POST_PAYOUT`). Existing Bamboo enums are all lowercase (`weekly`,
`active`). The new enums (`CircleTier`, `ScoreBucket`, `MemberExitType`,
`VouchStatus`) follow the existing convention so the codebase stays
uniform. If you want the spec's casing, it's a Prisma-level rename —
run `ALTER TYPE ... RENAME VALUE` per value and regenerate.

---

## 4. What Phase 1 changed

### Modified models

**`User`** — scoring + geo columns
- `currentScore Int @default(600)` — authoritative. Bounded 0–1000 by `CHECK` constraint.
- `tier CircleTier @default(silver)` — cached tier. Recomputed when score changes.
- `requiresProbationaryCycle Boolean @default(true)` — orthogonal to score. Gates high-value circle access until the user completes their first cycle.
- `probationUntil DateTime?` — optional time-based probation (e.g. after a major score drop).
- `lastLoginCountry`, `lastLoginIP` — opportunistically populated; anomaly detection is Phase 4.

**`GroupMember`** — exit + cycle tracking
- `leftAt DateTime?` — set when status flips to `removed`.
- `exitType MemberExitType?` — classifier output. `CHECK` constraint enforces exitType is null iff status is active.
- `payoutReceivedAt DateTime?` — when this member received their payout in this group.
- `firstCompletedCycleAt DateTime?`, `cyclesCompleted Int` — drive the tenure bucket without re-scanning `SusuRound` history.
- New index on `(userId, status)` for "how many active memberships" lookups.

**`Contribution`** — scoring caches
- `latenessRatio Float?` — days late / cadence days. Normalized across weekly/biweekly/monthly. Populated at payment classification time.
- `cureTimeHours Int?` — hours from dueDate to cured paidAt. Only set for cured payments.
- New index on `(contributorId, paidAt)` for the time-weighted on-time query.

### New models

**`ScoreEvent`** — append-only ledger of score changes.
- Append-only enforced by trigger (UPDATE and DELETE raise).
- `dedupeKey` with partial unique index `(userId, dedupeKey) WHERE dedupeKey IS NOT NULL` — callers that need idempotency set it; pure observation events leave it null.
- `scoreBefore` + `scoreAfter` checked against 0–1000 so a bad event can't slip in.
- Indexed on `(userId, timestamp)` and `(bucket, timestamp)`.

**`ScoreSnapshot`** — cached computed score.
- `inputsHash` = deterministic hash of inputs. `(userId, inputsHash)` unique so recomputation with identical inputs is a no-op.
- The read path reads the latest row for a user; the worker invalidates + recomputes when new ScoreEvents exist since `computedAt`.

**`Vouch`** — stake-based vouching.
- `stakeAmount` check-constrained to 10–50.
- Self-vouches blocked (`voucherId <> voucheeId` check).
- Max 3 active vouches per voucher enforced by trigger (backstop against concurrent inserts; app also validates).
- Reciprocal detection is app-level: two ACTIVE vouches in opposite directions between the same pair get weighted at 0.3x on each side.
- `lastRenewedAt` — bumped when vouchee completes a cycle; resets the 12→24mo linear decay.

**`Invite`** — phone-keyed invite tracking for "invite quality" metric.
- `inviteePhone` is the source of truth; `inviteeId` populates on signup.
- `firstCycleCompletedAt` populates when the invitee completes their first cycle → marks the invite `successful`.

### New enums
- `CircleTier`: `bronze`, `silver`, `gold`, `platinum`
- `ScoreBucket`: `payment`, `commitment`, `tenure`, `social`, `verification`
- `MemberExitType`: `clean_post_payout`, `noticed_pre_payout`, `silent_pre_payout`, `post_payout_ghost`
- `VouchStatus`: `active`, `resolved_success`, `resolved_failure`, `expired`

---

## 5. What's deferred (explicitly out of Phase 1)

- **Insurance pool**: no models, no fields. Phase 4.
- **Fee discounts**: no billing in Bamboo yet. Tier benefits enforce circle size, concurrent circles, and vouching permissions only.
- **Device fingerprinting**: `deviceFingerprints` array dropped.
- **Plaid / bank verification**: L3/L4 remain unreachable; the `kycLevel()` helper returns the L1/L2 mapping regardless.
- **Geo anomaly detection**: `lastLoginCountry`/`lastLoginIP` columns exist but the anomaly-trigger job is not wired.
- **A dedicated `Round` model** for "full continuous round" (every member has received one payout): derived from `SusuRound` at the service layer. If the derivation proves hot, we'll add a materialized `ContinuousRound` model in Phase 3.

---

## 6. Backfill plan

Existing data migrates to the new columns with zero manual intervention.
All added columns are nullable or defaulted:

| Column                                | Default        | Backfill needed? |
|---------------------------------------|----------------|------------------|
| `users.currentScore`                  | `600`          | No               |
| `users.tier`                          | `silver`       | No               |
| `users.requiresProbationaryCycle`     | `true`         | **Yes** — existing active users who already completed a cycle should have this flipped to `false`. One-time SQL in the scoring service's bootstrap job, not this migration. |
| `group_members.cyclesCompleted`       | `0`            | **Yes** — backfill from completed `susu_rounds` where `recipientId` = user. Scoring service will run this as a one-time reconciliation on first start. |
| `contributions.latenessRatio`         | `NULL`         | **Yes** — compute from `paidAt` vs `round.dueDate` for every historical `confirmed` contribution. Batch job, Phase 2. |

The reliability score (`/trust` page, `ReliabilityBadge`,
`reliability.service.ts`) will switch to reading from `ScoreSnapshot` once
the scoring service is live. Until then the existing reliability computation
continues to serve the UI — **no double-write needed**, because the new
system has no data to serve yet.

---

## 7. Phase 2 prerequisites (so the scoring service can be a pure function)

The scoring service will accept a plain data object as input:

```ts
interface ScoringInputs {
  user: { id, kycStatus, createdAt, currentScore, probationUntil };
  contributions: Array<{ paidAt, dueDate, cadenceDays, amount, status, latenessRatio, cureTimeHours }>;
  memberships: Array<{ groupId, cadenceDays, payoutPosition, totalPositions, joinedAt, leftAt, exitType, payoutReceivedAt, cyclesCompleted }>;
  vouchesGiven: Vouch[];
  vouchesReceived: Vouch[];
  invites: Array<{ acceptedAt, firstCycleCompletedAt, sentAt }>;
  organizerCircles: Array<{ status, completedMemberCount, totalMemberCount }>;
  now: Date;
}
```

The function returns `{ score, tier, breakdown, inputsHash }` — no DB access,
no side effects. A thin I/O layer fetches the inputs, calls the pure
function, writes ScoreEvent (if score changed) + ScoreSnapshot (if inputs
changed), and updates `User.currentScore` and `User.tier`.

This is the boundary we need before writing Phase 2 code.
