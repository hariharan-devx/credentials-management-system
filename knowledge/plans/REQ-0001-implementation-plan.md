# Implementation Plan

- **Task / Requirement**: `REQ-0001 — Personal Credentials & Secrets Vault`
- **Branch**: `feat/req-0001-credentials-vault`
- **Approval Status**: `Approved`

## 1. Work Breakdown & Agent Ownership

Every implementation step owns a **disjoint set of files** to prevent merge conflicts during Phase 5 TDD development.

| Step | Owner Agent | Target Files (Disjoint Ownership) | Workspace Mode | Depends On |
| --- | --- | --- | --- | --- |
| 0 | `orchestrator` | `pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, `docker-compose.yml`, `.env.example`, `.gitignore`, `packages/shared/**` | `inherit` | Plan Approval |
| 1 | `database-engineer` | `apps/api/drizzle.config.ts`, `apps/api/src/db/**`, `apps/api/drizzle/**`, `apps/api/test/db/**` | `inherit` | Step 0 |
| 2 | `backend-engineer` | `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/nest-cli.json`, `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/config/**`, `apps/api/src/common/**`, `apps/api/src/modules/**`, `apps/api/test/unit/**`, `apps/api/test/integration/**` | `branch` | Step 1 |
| 3 | `frontend-engineer` | `apps/web/**` | `branch` | Step 0 |
| 4 | `qa-engineer` | `tests/e2e/**`, `playwright.config.ts` (if E2E added) | `inherit` | Steps 2–3 |
| 5 | `security-engineer` | Read-only audit across `packages/shared`, `apps/api`, `apps/web` -> `knowledge/security/REQ-0001-security-report.md` | `inherit` | Steps 2–3 |
| 6 | `independent-code-reviewer` | Read-only `git diff` audit across all changed files | `inherit` | Steps 4–5 |
| 7 | `context-and-knowledge-sync` | `knowledge/project-context/**`, `knowledge/reports/REQ-0001-release-report.md`, `README.md` | `inherit` | Step 6 |

## 2. TDD & Execution Sequence

1. **Step 0 (Monorepo & Shared Contracts)**:
   - Initialize `pnpm` workspace, TypeScript base config, Docker Compose PostgreSQL service, and `packages/shared` Zod schemas (`auth`, `mfa`, `credentials` discriminated union, `error` envelope) + schema unit tests (`RED -> GREEN`).
2. **Step 1 (Database & Migrations — `database-engineer`)**:
   - Define Drizzle ORM tables, enums, FKs, and indexes in `apps/api/src/db/schema/*`.
   - Generate initial SQL migration (`0001_initial_vault_schema.sql`), run migration against Postgres, and verify schema constraints/indexes (`RED -> GREEN`).
3. **Step 2 (Backend — `backend-engineer`)**:
   - Write failing unit & integration tests (`RED`) for:
     - `CryptoService` (AES-256-GCM round-trip, AAD tamper rejection, key-version lookup, boot fail-fast on missing KEK).
     - `AuthService` & `MfaService` (registration, Argon2id, login, MFA challenge, refresh rotation & family revocation on replay, password reset preserving secrets, CSRF guard).
     - `CredentialsService` (typed CRUD, metadata-only list, audited reveal/copy, anti-IDOR cross-user denial).
   - Implement modules, guards, pipes, and redacting exception filter until all backend tests pass (`GREEN`), then refactor shared helpers (`REFACTOR`).
4. **Step 3 (Frontend — `frontend-engineer`, concurrent with Step 2 in `branch` workspace)**:
   - Write failing component/accessibility tests (`RED`) for auth/MFA forms, typed credential forms, masked-by-default detail view, auto-remask timer, clipboard auto-clear, and single-flight 401 refresh.
   - Implement React + TypeScript + MUI components and hooks (`GREEN`), then refactor (`REFACTOR`).
   - Integrate Step 2 & Step 3 branches cleanly into main working copy.
5. **Step 4 (Independent QA — `qa-engineer`)**:
   - Execute full test suites (shared, DB, backend unit/integration, frontend component/a11y, E2E/smoke covering `AC-1`..`AC-12`) against real PostgreSQL and running services; record exact observed command outputs.
6. **Step 5 (Security Audit — `security-engineer`)**:
   - Audit IDOR/BOLA, mass assignment, AES-GCM IV/AAD/KEK handling, cookie flags, CSRF enforcement, rate limits, and log/error redaction.
7. **Step 6 (Independent Code Review — `independent-code-reviewer`)**:
   - Audit full `git diff` for duplication, complexity, and standards adherence.
8. **Step 7 (Knowledge Sync & Release Readiness)**:
   - Update `knowledge/project-context/traceability-matrix.md` and emit `knowledge/reports/REQ-0001-release-report.md`.

## 3. Rollback & Contingency Plan

- **Before Merge / In Branch**: Steps 2 and 3 run in isolated `branch` workspaces; failing or conflicting changes can be discarded or re-targeted without corrupting the main workspace.
- **Database Schema**: Greenfield migration `0001_initial_vault_schema.sql` can be cleanly reset in dev/test via `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` + re-run, and any post-initial changes must use forward-fix expand-and-contract migrations.
- **Crypto KEK Changes**: Never remove prior `VAULT_KEK_KEYS_JSON` versions until all `credentials.key_version` rows have been rotated to the active version; rollback only requires reverting `VAULT_KEK_ACTIVE_VERSION` if old keys remain present.
