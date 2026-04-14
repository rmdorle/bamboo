# Security Policy

## Supported Versions

Bamboo is in active early-stage development. Only the `main` branch receives security fixes.

| Version | Supported          |
| ------- | ------------------ |
| main    | Yes                |
| < 0.1.0 | No                 |

## Reporting a Vulnerability

If you believe you have found a security vulnerability in Bamboo, please report it privately. **Do not open a public GitHub issue.**

**Private reporting channels (in order of preference):**

1. **GitHub Private Vulnerability Report** — on this repository, click `Security` → `Report a vulnerability`.
2. **Email** — send details to the repository owner. Use the email listed in the `git log` author field, or contact the maintainer directly.

Please include, when possible:

- A description of the vulnerability and its potential impact
- Steps to reproduce (a minimal proof-of-concept is ideal)
- The commit SHA or version you tested against
- Any suggested remediation

## Response Expectations

- **Acknowledgement:** within 3 business days of the report
- **Initial assessment:** within 7 business days
- **Fix target:** depends on severity — critical issues are patched within 14 days when feasible

Please allow a reasonable disclosure window before making the vulnerability public. Coordinated disclosure keeps users safe.

## In Scope

- Authentication and session handling (phone OTP, JWT issuance, JWT verification)
- Authorization (group membership, admin-only actions)
- Input validation and injection (Zod schemas, Prisma queries)
- Audit-log integrity (AuditLog is insert-only; update/delete are blocked at the data layer)
- Secret handling and environment configuration

## Out of Scope

- Attacks requiring physical access to a user's unlocked device
- Social engineering of Bamboo users or operators
- Rate-limit bypasses on the in-memory OTP store used in Phase 1 local development (production uses Redis — see roadmap)
- Denial-of-service from unlimited contribution volume (capacity planning, not security)
- Findings against dependencies with no demonstrated impact on Bamboo

## Handling Secrets

- Never commit `.env` files or credentials. Use `.env.example` as the template.
- Rotate any secret that has been exposed in git history, logs, screenshots, or shared tooling.
- Production secrets belong in a managed secret store, not in `.env` files checked out on developer machines.
