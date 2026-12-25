# Credentials Management System (Secrets & API Vault)

Personal single-user secrets and API credentials vault built as a `pnpm` monorepo with React + TypeScript + MUI (`apps/web`), NestJS + Zod + Drizzle ORM + PostgreSQL (`apps/api`), and shared Zod contracts (`packages/shared`).

## Architecture & Security Highlights

- **Server-Side Envelope Encryption (`AES-256-GCM`)**: Each credential payload uses a fresh 256-bit DEK and 96-bit IV with AAD bound to `userId:credentialId:type:keyVersion`, wrapped by a versioned server KEK (`VAULT_KEK_ACTIVE_VERSION` / `VAULT_KEK_KEYS_JSON`).
- **HTTP-Only Cookie Auth + CSRF**: Dual HTTP-only cookies (`vault_access` JWT + rotating `vault_refresh` with SHA-256 hash & `familyId` replay detection), double-submit `vault_csrf` / `X-CSRF-Token` + `Origin` checks, and optional TOTP MFA with single-use recovery codes.
- **Strict Ownership Isolation**: Every credential query/mutation/reveal scopes by `userId = authUser.id`.
- **Masked-by-Default UI**: Secrets render masked until explicitly revealed or copied (`POST /api/v1/credentials/:id/reveal`), with automatic re-masking, tab-hide wiping, and clipboard auto-clear timers.

## Prerequisites

- **Node.js**: `>= 24.7.0` (uses built-in `node:crypto` `argon2id`)
- **pnpm**: `>= 9.0.0`
- **PostgreSQL**: `16+` (via `docker compose up -d` or local Postgres)

## Quick Start

```bash
cp .env.example .env
docker compose up -d
pnpm install
pnpm db:migrate
pnpm dev:api
pnpm dev:web
```

## Verification Commands

```bash
pnpm build
pnpm typecheck
pnpm test
```

## SDLC & Architecture Docs

- [Requirements (`REQ-0001`)](knowledge/requirements/REQ-0001-credentials-vault.md)
- [Technical Design](knowledge/design/REQ-0001-technical-design.md)
- [Architecture Overview](knowledge/architecture/overview.md)
- [Security Report](knowledge/security/REQ-0001-security-report.md)
- [Release Readiness Report](knowledge/reports/REQ-0001-release-report.md)
- [Traceability Matrix](knowledge/project-context/traceability-matrix.md)
