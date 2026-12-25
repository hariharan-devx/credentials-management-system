# Security Assessment & Remediation Report

- **Target Scope**: `REQ-0001` — Personal Credentials & Secrets Vault (`packages/shared`, `apps/api`, `apps/web`)
- **Auditor**: `security-engineer` + `independent-code-reviewer`
- **Date**: `2026-12-25`
- **Assessment Basis**: Full static security & code inspection across `packages/shared/src/**`, `apps/api/src/**`, `apps/api/drizzle/**`, `apps/web/src/**`, plus automated unit, DB schema, Supertest HTTP integration, and React component tests.

## 1. Threat & Surface Summary

- **Entry Points**: `/api/v1/auth/*` (cookie/CSRF-protected auth, MFA, password reset), `/api/v1/credentials/*` (cookie/CSRF/JWT-protected vault CRUD + reveal), `/api/v1/health`, and React SPA routes (`/login`, `/register`, `/mfa-verify`, `/forgot-password`, `/reset-password`, `/vault`, `/settings/security`).
- **Auth & RBAC Model**: Single-user personal vault (`userId` ownership isolation on all credential queries/mutations); dual HTTP-only cookies (`vault_access` JWT + rotating `vault_refresh` token with `familyId` reuse detection); double-submit `vault_csrf` + `Origin`/`Referer` verification; optional TOTP MFA (`otpauth`).
- **Sensitive Data**: Passwords (Argon2id), TOTP secrets (`AES-256-GCM` with `userId:mfa:keyVersion` AAD), credential secret payloads (`AES-256-GCM` per-record DEK wrapped by versioned KEK with `userId:credentialId:type:keyVersion` AAD), refresh/reset/recovery tokens (SHA-256 hashed).

## 2. Findings

| ID | Severity | Category (OWASP / API) | Location | Evidence & Exploit Path | Status |
| --- | --- | --- | --- | --- | --- |
| `SEC-01` | `Medium` | `API4:2023 Unrestricted Resource Consumption` | `apps/api/src/app.module.ts`, `apps/api/src/common/throttler.guard.ts` | `VaultThrottlerGuard` ran before `JwtAuthGuard`, leaving `request.user` undefined so `/credentials/:id/reveal` fell back to IP tracking instead of `user:<id>`. | **Fixed & Verified** |
| `SEC-02` | `Medium` | `A02/A05 Security Misconfiguration` | `apps/api/src/modules/auth/mailer.port.ts` | `DevInMemoryMailer` retained unbounded reset tokens in heap and lacked a production guard. | **Fixed & Verified** (bounded to 100 entries + throws in `NODE_ENV=production`) |
| `SEC-03` | `Low` | `A05 Security Misconfiguration` | `apps/api/src/config/env.schema.ts` | `COOKIE_SECURE` defaulted to `false` without enforcing `true` when `NODE_ENV=production`. | **Fixed & Verified** |
| `SEC-04` | `Low` | `API2:2023 Broken Authentication` | `apps/api/src/modules/auth/auth.service.ts` | Stateless `vault_mfa_challenge` JWT `jti` is not tracked in a server revocation list for its 5-minute TTL. | **Open (Accepted Residual Risk for MVP)** |
| `SEC-05` | `Low` | `A09 Logging & Monitoring / UI State` | `apps/web/src/components/CredentialDetailDrawer.tsx` | Per-field `Copy` in revealed view bypassed `intent: 'copy'` audit call, and credential switch while open did not wipe revealed state + abort in-flight requests. | **Fixed & Verified** |

## 3. Remediation & Verification Evidence

- **`SEC-01` Fix**: Reordered `APP_GUARD` in [app.module.ts](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/api/src/app.module.ts) to `CsrfGuard` -> `JwtAuthGuard` -> `VaultThrottlerGuard`. Added unit test in [guards-and-pipes.spec.ts](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/api/test/unit/guards-and-pipes.spec.ts) (`VaultThrottlerGuard` returns `user:<id>`).
- **`SEC-02` Fix**: Added `MAX_DEV_OUTBOX_SIZE = 100` eviction and `NODE_ENV === 'production'` guard in [mailer.port.ts](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/api/src/modules/auth/mailer.port.ts).
- **`SEC-03` Fix**: Enforced `cookieSecure: parsed.NODE_ENV === 'production' ? true : parsed.COOKIE_SECURE` in [env.schema.ts](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/api/src/config/env.schema.ts) and verified via [env.spec.ts](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/api/test/unit/env.spec.ts).
- **`SEC-05` Fix**: Updated [CredentialDetailDrawer.tsx](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/web/src/components/CredentialDetailDrawer.tsx) with `AbortController` cancellation, unconditional reset on `[open, credential?.id]`, pure `setInterval` + effect cleanup, clipboard timer unmount cleanup, and audited `handleFieldCopy`. Verified via [credential-detail.test.tsx](file:///home/hariharan/Hariharan/learning/credentials-management-system/apps/web/test/credential-detail.test.tsx).
- **Regression Verification**: Full monorepo `pnpm build`, `pnpm typecheck`, and `pnpm test` (`@vault/shared`: `6/6`, `@vault/api`: `36/36`, `@vault/web`: `16/16` — total `58/58` tests passed).

## 4. Residual Risk & Coverage Limitations

1. **Production Mailer Adapter Required**: `DevInMemoryMailer` throws when `NODE_ENV=production`; a real SMTP/transactional email `MailerPort` implementation must be wired before production deployment.
2. **Stateless Access & MFA Challenge JWTs**: `vault_access` (15m) and `vault_mfa_challenge` (5m) remain stateless until expiry.
3. **Reverse Proxy & Distributed Rate Limiting**: `apps/api/src/main.ts` does not configure Express `trust proxy` or a Redis-backed throttler store; configure both before multi-instance / reverse-proxy production deployment.
4. **No Live Browser E2E or `pnpm audit` Executed**: Frontend was verified via Vitest + Testing Library (`jsdom` + mocked `fetch`) and backend via Supertest against PostgreSQL 18.7; live browser Playwright E2E and external penetration testing were not run.
