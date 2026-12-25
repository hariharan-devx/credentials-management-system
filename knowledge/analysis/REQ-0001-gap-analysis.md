# Impact, Dependency & Gap Analysis

- **Requirement ID**: `REQ-0001`
- **Analyst**: `business-analyst` / `solution-architect`
- **Date**: `2026-12-25`

## 1. Existing Behavior Summary

Direct inspection of `/home/hariharan/Hariharan/learning/credentials-management-system` (`ls -la`) confirmed the repository is currently an **empty greenfield directory** containing no `package.json`, source files, database migrations, configuration files, or tests.

## 2. Gap Analysis

| Requirement | Current State | Gap / Delta | Resolution Needed |
| --- | --- | --- | --- |
| `FR-1`..`FR-5`, `FR-11` (Auth, Cookies, CSRF, MFA) | No backend or auth module exists | Entire NestJS auth module, Argon2id hashing, dual HTTP-only JWT/refresh cookies, token-family revocation, CSRF guard, and optional TOTP MFA missing | Scaffold `apps/api` auth module + Drizzle `users`, `refresh_tokens`, `password_reset_tokens`, `mfa_recovery_codes` tables |
| `FR-6`..`FR-10` (Vault CRUD, Envelope Encryption, Reveal/Copy) | No vault domain or crypto service exists | AES-256-GCM envelope encryption service (DEK/KEK wrapping), typed credential Zod schemas, ownership-scoped CRUD, and audited reveal endpoint missing | Create `packages/shared` schemas, `apps/api` crypto + credentials modules, and `credentials` table |
| `FR-12` (Audit Trail) | No audit logging exists | Transactional immutable audit persistence and log-redaction pipeline missing | Add `audit_logs` table + NestJS audit service + global redacting logger/filter |
| `FR-8`, `FR-10`, `NFR-8` (React + MUI Vault UI) | No frontend exists | React + TypeScript + MUI app, auth/MFA flows, typed credential forms, masked-by-default detail view, auto-remask & clipboard clear missing | Scaffold `apps/web` with Vite/React/TS/MUI and cookie-based API client |
| Monorepo Tooling & DB Runtime | Empty directory | No `pnpm-workspace.yaml`, TypeScript configs, Drizzle config, Docker Compose for PostgreSQL, or test runners | Initialize `pnpm` monorepo (`apps/web`, `apps/api`, `packages/shared`) and Postgres dev/test config |

## 3. Dependency & Blast-Radius Map

- **Backend Modules / Services (Planned)**: `apps/api/src/modules/{auth,crypto,credentials,audit,health}` + global CSRF/Auth guards, Zod validation pipe, exception filter
- **Frontend Components / State (Planned)**: `apps/web/src/{api,auth,vault,mfa,components,pages}`
- **Database Tables / Migrations (Planned)**: `users`, `refresh_tokens`, `mfa_recovery_codes`, `password_reset_tokens`, `credentials`, `audit_logs` (managed via Drizzle ORM + `drizzle-kit`)
- **Shared Contracts (Planned)**: `packages/shared` (Zod schemas & inferred TS types for auth, credential union types, API error envelopes)
- **External Integrations / Webhooks**: None for MVP (local/SMTP or dev-console adapter interface for password reset token delivery to be specified in Phase 3)
- **Auth / RBAC / Security Boundaries**: HTTP-only cookie boundary, CSRF guard boundary, per-user `userId` query isolation boundary, server KEK secret boundary (`ENV`/KMS)
- **Background Jobs / Queues**: None required for MVP (expired token cleanup can run lazily or via lightweight scheduled cleanup if needed later)

## 4. Ambiguities & Clarification Log

| ID | Ambiguity / Contradiction | Impact if Assumed | Question Asked | Stakeholder Answer / Status |
| --- | --- | --- | --- | --- |
| `Q-1` | Tenancy & sharing model (personal vs. team RBAC) | Wrong DB foreign keys (`userId` vs `orgId`), RBAC policies, and UI workflows | What tenancy, sharing, and RBAC model should the credentials vault support? | **Resolved (`A1`)**: Personal Single-User Vaults only (strict per-user ownership; no team sharing) |
| `Q-2` | Encryption model (server-side envelope vs. client zero-knowledge E2EE) | Fundamentally changes crypto flow, password reset recoverability, and backend schema | Which encryption-at-rest and key management model should protect stored secret values? | **Resolved (`A2`)**: Server-side Envelope Encryption (`AES-256-GCM` with per-record/vault DEK wrapped by server KEK) |
| `Q-3` | Credential types & lifecycle scope (versioning, expiry, soft-delete) | Bloats or omits schema tables and UI forms | Which credential types and lifecycle capabilities should be included in scope? | **Resolved (`A3`)**: Structured types (`API_KEY`, `LOGIN`, `OAUTH2_CLIENT`, `KV_BUNDLE`); versioning/expiry/soft-delete out of scope for MVP |
| `Q-4` | Auth onboarding, cookie rotation, CSRF, and MFA policy | Impacts cookie flags, token tables, CSRF middleware, and login UX | How should HTTP-only JWT cookie authentication, CSRF protection, and onboarding work? | **Resolved (`A4`)**: Self-registration + Dual HTTP-only cookies (short-lived access JWT + rotating refresh token) + CSRF protection + optional TOTP MFA |
| `Q-5` | Secret reveal UX, audit visibility, service tokens, bulk import/export | Changes endpoint surface (Bearer vs cookie), UI components, and threat model | Which secret exposure, auditability, and access features are required? | **Resolved (`A5`)**: Masked-by-default UI with explicit audited Reveal/Copy actions and auto-remask/clipboard clear (service tokens, audit UI viewer, bulk import/export out of scope) |
| `Q-6` | Repo layout & SDLC artifact persistence | Determines directory structure before scaffolding | How should Phase 1/2 SDLC docs be stored and what repo layout should target architecture assume? | **Resolved (`A6`)**: Monorepo (`pnpm` workspaces: `apps/web`, `apps/api`, `packages/shared`) + write Phase 1/2 SDLC docs under `knowledge/` |

## 5. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Cross-user IDOR/BOLA on credential read/reveal/update/delete | Med | High | Enforce `AND(eq(credentials.id, id), eq(credentials.userId, user.id))` in repository queries + mandatory negative IDOR integration tests |
| Server KEK exposure or improper AES-GCM IV reuse | Low | High | Generate fresh CSPRNG 96-bit IV + 256-bit DEK per encryption; load KEK strictly from validated server env/secret store; never log crypto material |
| CSRF attacks against HTTP-only cookie endpoints | Med | High | Enforce `SameSite=Lax`/`Strict`, strict CORS allowlist, Origin check, and double-submit CSRF token guard on all mutating routes |
| Refresh token replay after theft | Med | High | Store hashed refresh tokens with `familyId`; revoke full token family on any reuse of a previously rotated token |
| Plaintext secret leakage in browser memory/clipboard/logs | Med | High | Metadata-only list endpoints, explicit reveal endpoint, UI auto-remask & clipboard clear timers, and global logger/error redaction |
