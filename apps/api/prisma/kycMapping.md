# KYC Level Mapping

Documents how Bamboo's existing `KycStatus` enum maps to the L0–L4 levels
used by the Circle Score verification bucket.

Canonical code: `apps/api/src/services/circleScore/calculators/verification.ts`

---

## Level table

| `kycStatus` in DB | Suspension? | KYC Level | Verification pts | Notes |
|---|---|---|---|---|
| `unverified` | no | L1 | 10 | Phone is SMS-verified at signup — floor for all new users |
| `pending` | no | L1 | 10 | Submission under review; risk equivalent to unverified |
| `verified` | no | L2 | 20 | Gov-ID approved; current ceiling for live integrations |
| `rejected` | no | L0 | 0 | Active failure ≠ not started; deliberate downgrade |
| *(any)* | yes | L0 | 0 | Suspended users lose verification credit until reinstated |

## Unreachable levels (reserved for future integrations)

| KYC Level | Verification pts | Required integration |
|---|---|---|
| L3 | 35 | Bank verification via Plaid |
| L4 | 50 | Address + liveness check |

When Plaid ships, add a new `KycStatus` value (e.g. `bank_verified`) and add
its case to the `kycLevelFromStatus` switch in `verification.ts`.  The scoring
service picks it up automatically — no other change needed.

## Why `rejected` maps to L0, not L1

`unverified` means "hasn't tried yet" — a neutral state. `rejected` means the
platform reviewed the submission and declined it, which is a different risk
signal. Mapping both to L1 would treat active verification failure the same as
inaction.

## Why suspension maps to L0 regardless of kycStatus

A suspended user may have `kycStatus = 'verified'` if they were suspended after
passing ID verification. Awarding them L2 (20 pts) while suspended would allow
score exploitation. L0 on suspension means the verification credit is not
permanently lost — it returns immediately on reinstatement without a new KYC
submission.
