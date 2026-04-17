# Security Policy

## Supported Versions

Bamboo ("Cuckoo") is in active early-stage development. Security fixes are
applied only to the `main` branch — there are no backported release branches
at this time.

| Version | Supported |
| ------- | --------- |
| main    | Yes       |
| < 0.1.0 | No        |

## Reporting a Vulnerability

If you believe you have found a security vulnerability in Bamboo, please
report it **privately**. **Do not open a public GitHub issue, pull request,
or discussion for security bugs** — public disclosure before a fix is
available puts users at risk.

### Private reporting channels (in order of preference)

1. **Email:** `security@bamboo.app`
2. **GitHub Private Vulnerability Report** — on this repository, go to
   `Security` tab and click `Report a vulnerability`.

### What to include

When possible, please include:

- A description of the vulnerability and its potential impact
- Steps to reproduce (a minimal proof-of-concept is ideal)
- The commit SHA or version you tested against
- Any suggested remediation
- Whether the issue has been disclosed anywhere else

### PGP / signed reports

If your report contains sensitive proof-of-concept data, request a PGP key
in your first email and we will reply with a public key before you send the
payload.

## What Happens After You Report

| Stage                                | Target SLA                                |
| ------------------------------------ | ----------------------------------------- |
| Acknowledgement of receipt           | Within **48 hours**                       |
| Triage + initial severity assessment | Within **5 business days**                |
| Fix for critical / high severity     | Within **90 days** (sooner when feasible) |
| Fix for medium / low severity        | Best-effort, tracked in a security issue  |
| Coordinated public disclosure        | After fix is deployed, with credit        |

We practise **coordinated disclosure**: once a fix is deployed, we will
publish a security advisory on GitHub and (where applicable) request a CVE.
Reporters are credited by name or handle unless they prefer anonymity.

Please allow a reasonable disclosure window before making the vulnerability
public. If we fail to respond within the SLAs above, you are free to
escalate by contacting the repository owner through any public channel.

## Scope

### In scope

- **API endpoints** under `apps/api/src/routes/*` — auth, groups,
  marketplace, payments, webhooks, KYC, admin platform, USSD, devices
- **Authentication and session handling** — phone OTP issuance and
  verification, JWT signing and verification, refresh-token rotation,
  admin email + password login
- **Authorization** — group membership checks, admin-only routes,
  role-based access (super_admin / reviewer)
- **Payment flows** — MTN and Orange Money webhook signature verification,
  disbursement initiation, payout allocation, ledger integrity, idempotency
  keys, double-spend / replay protection
- **Circle Score integrity** — any path that allows a user to inflate their
  own score, suppress penalties, or manipulate another member's score
- **KYC pipeline** — image upload path traversal, presigned URL abuse,
  reviewer-only fields leaking to submitters
- **Input validation and injection** — Zod schema bypasses, Prisma query
  injection, SQL injection through raw queries, SSRF in outbound calls
- **Audit-log integrity** — the `AuditLog` table is intended to be
  insert-only; any path that allows update/delete is a security bug
- **Secret handling** — logging secrets, leaking via error messages,
  insecure defaults in environment configuration

### Out of scope

- **Rate-limit bypasses** on the in-memory OTP store used in Phase 1 local
  development (production uses Redis — see roadmap)
- **Spam / bulk sign-up abuse** without a demonstrated security impact
- **Social engineering** of Bamboo users, operators, or maintainers
- **Physical access attacks** on an unlocked user device
- **Denial-of-service** from unlimited contribution or request volume —
  this is capacity planning, not a security bug
- **Findings against transitive dependencies** with no demonstrated
  exploit path in Bamboo's code
- **Self-XSS, clickjacking on pages with no sensitive state, missing
  best-practice headers without a concrete exploit**
- **Reports generated solely by automated scanners** without manual
  validation

## Bug Bounty

Bamboo **does not currently run a paid bug bounty program**. Reporters will
be credited in the security advisory and (where contact info is provided)
thanked publicly, but monetary rewards are not available at this time.

## Handling Secrets

- Never commit `.env` files, credentials, PEM keys, or service-account JSON.
  Use `.env.example` as the template — it contains placeholder values only.
- Rotate any secret that has been exposed in git history, logs, CI output,
  screenshots, or shared tooling. Rotation is required even if the file is
  later removed from the working tree — git history retains it.
- Production secrets belong in a managed secret store (e.g. AWS Secrets
  Manager, HashiCorp Vault, GCP Secret Manager), **not** in `.env` files
  checked out on developer machines.
- JWT signing secrets, webhook HMAC secrets, and disbursement bearer tokens
  must be rotated on any suspected compromise and on a scheduled cadence
  (minimum: once per 180 days).
