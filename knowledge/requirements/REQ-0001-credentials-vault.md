# Requirement Specification

- **ID**: `REQ-0001`
- **Title**: Personal Credentials & Secrets Vault
- **Source Type**: `Direct Instruction`
- **Source Reference**: User prompt (`/sdlc-new-feature`) and Stakeholder Clarification Gate (`A1`–`A6`)
- **Classification**: `New Feature`
- **Priority / Severity**: `P0`
- **Status**: `Clarified`

## 1. Business Context & Problem Statement

Users need a secure, self-hosted web application to store and manage sensitive API keys, login credentials, OAuth2 client secrets, and `.env`/key-value bundles. Raw credentials must never be stored in plaintext in the database, exposed in list responses, persisted in browser storage (`localStorage`/`sessionStorage`), or leaked in application logs. The system must combine strong server-side envelope encryption with HTTP-only JWT cookie authentication, CSRF protection, optional TOTP MFA, strict per-user ownership isolation, and masked-by-default UI interactions with audited reveal/copy controls.

## 2. Scope

### In Scope
- Personal single-user vaults with strict per-user ownership (`userId` isolation).
- Self-registration, login, logout, rotating refresh tokens, password reset, and optional TOTP MFA.
- Dual HTTP-only cookie authentication (short-lived access JWT + rotating refresh token) with CSRF protection.
- Server-side envelope encryption (`AES-256-GCM`) using per-record (or per-vault) Data Encryption Keys (DEKs) wrapped by a server Key Encryption Key (KEK).
- Typed credential management for:
  - `API_KEY` (API key / token)
  - `LOGIN` (username, password, URL)
  - `OAUTH2_CLIENT` (client ID, client secret, token URL, scopes)
  - `KV_BUNDLE` (key-value pairs / `.env`-style bundle)
- Metadata search/filtering and pagination (returning metadata only, never decrypted secrets in list endpoints).
- Masked-by-default React + MUI UI with explicit `Reveal` and `Copy` actions, automatic re-masking timer, and automatic clipboard clearing.
- Immutable backend audit log recording auth events, credential CRUD, and `Reveal`/`Copy` actions (without logging plaintext secrets).
- Monorepo workspace structure (`pnpm` workspaces: `apps/web`, `apps/api`, `packages/shared`).

### Out of Scope
- Multi-tenant team workspaces, organization sharing, and cross-user RBAC (`A1`).
- Client-side zero-knowledge end-to-end encryption (`A2`).
- Secret version history / rollback, expiration dates / rotation reminders, and soft-delete / trash recovery (`A3`).
- In-app audit log viewer UI, scoped machine/service Bearer API tokens, and bulk `.env`/JSON import/export (`A5`).

## 3. Actors & Permissions

| Actor / Role | Permitted Actions | Prohibited Actions |
| --- | --- | --- |
| Unauthenticated Visitor | Self-register (`FR-1`), log in (`FR-2`), complete MFA login challenge (`FR-4`), rotate refresh token with valid refresh cookie (`FR-3`), request/confirm password reset (`FR-5`) | Read, create, update, reveal, or delete any credential; access user profile or MFA management endpoints |
| Authenticated Vault Owner (`USER`) | Manage own profile & TOTP MFA (`FR-4`), create/list/search/update/delete own credentials (`FR-6`–`FR-9`), explicitly reveal/copy own secret payload (`FR-10`), log out (`FR-3`) | Access, list, reveal, update, or delete any credential belonging to another `userId` (cross-user IDOR/BOLA strictly prohibited) |

## 4. Functional Requirements

| ID | Requirement Statement | Priority |
| --- | --- | --- |
| `FR-1` | **User Self-Registration**: Register a user with email and password validated by strict Zod schemas, hash the password using Argon2id, enforce unique email constraint, and issue initial session cookies or require login without leaking whether an email already exists in error details where avoidable (or returning standard conflict handling per API policy). | Must |
| `FR-2` | **HTTP-Only Cookie Login**: Authenticate email + password (and TOTP challenge if MFA is enabled), then issue a short-lived HTTP-only JWT access cookie and a rotating HTTP-only refresh token cookie, storing only a cryptographic hash of the refresh token in PostgreSQL. | Must |
| `FR-3` | **Token Refresh, Rotation & Logout**: Validate refresh cookie against stored hashed token, rotate to a new refresh token + access JWT inside a transaction, revoke the entire token family if refresh-token reuse is detected, and revoke + clear cookies on logout. | Must |
| `FR-4` | **Optional TOTP MFA**: Allow an authenticated user to enroll in TOTP MFA (generating an encrypted TOTP secret and hashed one-time recovery codes), verify activation, require MFA during login when enabled, and disable MFA with password/TOTP verification. | Should |
| `FR-5` | **Password Reset**: Allow password reset via single-use time-limited reset token (hashed in DB) while preserving access to existing encrypted credentials (via server KEK envelope encryption), and revoke all active refresh sessions upon password reset. | Must |
| `FR-6` | **Typed Credential Creation**: Allow authenticated users to create credentials of type `API_KEY`, `LOGIN`, `OAUTH2_CLIENT`, or `KV_BUNDLE` using discriminated Zod schemas (`packages/shared`) with separate non-secret metadata (`name`, `description`, `tags`, `type`) and secret payload. | Must |
| `FR-7` | **Server-Side Envelope Encryption**: Encrypt serialized secret payloads with `AES-256-GCM` using a fresh per-record 256-bit DEK and unique 96-bit IV, wrap the DEK with the server KEK (`keyVersion` tracked), and store ciphertext, auth tag, wrapped DEK, and key version in PostgreSQL. | Must |
| `FR-8` | **Metadata-Only Listing & Filtering**: Provide paginated listing and filtering (by `type`, `tag`, or search on non-secret metadata) scoped to `authenticatedUser.id`, returning only non-secret metadata and masked indicators—never decrypted secret payloads. | Must |
| `FR-9` | **Owned Credential Update & Deletion**: Allow the owning user to update metadata and/or rotate/update the encrypted secret payload (generating a new IV and DEK), and permanently delete owned credentials, enforcing `userId` ownership at query and service layers. | Must |
| `FR-10` | **Audited Reveal & Copy with Auto-Clear**: Render all secret values masked by default in the UI. Require an explicit `Reveal` or `Copy` action calling a dedicated backend reveal endpoint, emit an immutable audit log event (`CREDENTIAL_REVEALED` / `CREDENTIAL_COPIED`), auto-remask revealed secrets in UI memory after a configurable timeout, and clear copied secrets from the clipboard after a configurable timeout. | Must |
| `FR-11` | **CSRF Protection**: Protect all cookie-authenticated state-changing endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) using `SameSite` cookie attributes plus Origin/Referer checks and/or a double-submit CSRF token header validated by a NestJS guard. | Must |
| `FR-12` | **Immutable Backend Audit Trail**: Record structured audit events (`AUTH_REGISTER`, `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILURE`, `AUTH_LOGOUT`, `AUTH_TOKEN_REUSE_DETECTED`, `MFA_ENABLED`, `MFA_DISABLED`, `CREDENTIAL_CREATED`, `CREDENTIAL_UPDATED`, `CREDENTIAL_DELETED`, `CREDENTIAL_REVEALED`, `CREDENTIAL_COPIED`) in PostgreSQL without storing plaintext secrets or tokens. | Must |

## 5. Non-Functional Requirements

- **Security & Privacy**:
  - `NFR-1`: **Cryptographic Controls** — `AES-256-GCM` with CSPRNG 96-bit IVs and 256-bit DEKs; Argon2id password hashing; SHA-256/HMAC-SHA256 for stored refresh/reset tokens; constant-time comparison (`crypto.timingSafeEqual`) for CSRF/token checks.
  - `NFR-2`: **Strict Ownership Isolation (Anti-IDOR/BOLA)** — Every credential query and mutation must filter by `WHERE id = :id AND user_id = :authUserId`; unauthorized cross-user requests must never return secret data or metadata.
  - `NFR-3`: **Cookie, CORS & Header Hardening** — `HttpOnly`, `Secure` (production), `SameSite=Lax` (or `Strict`), path-scoped refresh cookie; strict CORS allowlist with `credentials: true`; Helmet security headers; zero token/secret persistence in `localStorage`, `sessionStorage`, or URL query strings.
  - `NFR-4`: **Rate Limiting** — Apply endpoint rate limits on `/auth/*` and `/credentials/:id/reveal` to mitigate credential stuffing, brute-force MFA guessing, and automated secret scraping.
  - `NFR-5`: **Log & Error Redaction** — Redact sensitive keys (`password`, `secret`, `token`, `dek`, `kek`, `cookie`, `authorization`, `totpSecret`) from all logs and HTTP error responses; reject unknown request properties (`.strict()` in Zod) to prevent mass assignment.
- **Performance & Scale**:
  - `NFR-6`: **Indexed Pagination** — Paginate credential list endpoints (default limit 20, max 50) backed by PostgreSQL composite indexes on `(user_id, updated_at DESC)` and `(user_id, type)`.
- **Reliability & Idempotency**:
  - `NFR-7`: **Transactional State Transitions** — Execute refresh-token rotation, password reset + session revocation, and credential mutations + audit logging inside PostgreSQL ACID transactions.
- **Accessibility & UX**:
  - `NFR-8`: **WCAG 2.1 AA & Responsive MUI UX** — Keyboard-navigable forms, dialogs, and Reveal/Copy buttons with proper ARIA labels, status live-regions for clipboard/mask timers, and explicit loading, empty, validation-error, and API-error states.

## 6. Acceptance Criteria (Given / When / Then)

- **AC-1 (Registration & Password Hashing)**: **Given** an unauthenticated visitor submits a valid email and strong password to `POST /api/auth/register`, **When** the request is processed, **Then** a new user record is created with an Argon2id password hash (never plaintext), `201` is returned without exposing `passwordHash`, and an `AUTH_REGISTER` audit event is persisted.
- **AC-2 (HTTP-Only Cookie Login)**: **Given** a registered user without MFA enabled submits valid credentials to `POST /api/auth/login`, **When** authentication succeeds, **Then** the response sets HTTP-only access JWT and refresh token cookies, returns non-sensitive user profile info in the JSON body (never the JWTs), and records `AUTH_LOGIN_SUCCESS`.
- **AC-3 (MFA Login Challenge)**: **Given** a user has TOTP MFA enabled, **When** they submit valid email and password to `POST /api/auth/login`, **Then** full vault access cookies are **not** issued yet; instead a short-lived MFA-pending challenge is returned and full cookies are issued only after a valid TOTP (or unused recovery) code is verified.
- **AC-4 (Refresh Token Rotation & Reuse Detection)**: **Given** an authenticated user holds a valid refresh cookie `R1`, **When** `POST /api/auth/refresh` is called, **Then** `R1` is revoked, a new refresh cookie `R2` and fresh access JWT cookie are issued; **And When** an attacker or stale client replays `R1`, **Then** `401 Unauthorized` is returned, the entire session family is revoked, and `AUTH_TOKEN_REUSE_DETECTED` is audited.
- **AC-5 (CSRF Enforcement)**: **Given** an authenticated user has valid session cookies, **When** a `POST`/`PATCH`/`DELETE` request is sent without a valid CSRF token / trusted Origin, **Then** the backend rejects the request with `403 Forbidden` before executing any state change.
- **AC-6 (Create & Encrypt Typed Credential)**: **Given** an authenticated user submits a valid `API_KEY`, `LOGIN`, `OAUTH2_CLIENT`, or `KV_BUNDLE` credential, **When** `POST /api/credentials` executes, **Then** the secret payload is encrypted with AES-256-GCM + unique wrapped DEK, ciphertext/metadata are stored in PostgreSQL, `CREDENTIAL_CREATED` is audited, and the response omits plaintext secrets.
- **AC-7 (Invalid Type Payload Rejection)**: **Given** an authenticated user submits `type: "OAUTH2_CLIENT"` missing `clientSecret` or containing unrecognized fields, **When** Zod validation runs, **Then** the API returns `400 Bad Request` with structured field errors and writes nothing to PostgreSQL.
- **AC-8 (Metadata-Only List Isolation)**: **Given** User A owns 3 credentials and User B owns 2 credentials, **When** User A requests `GET /api/credentials`, **Then** only User A's 3 credential metadata records are returned and no decrypted secret fields appear in the payload.
- **AC-9 (Cross-User IDOR Prevention)**: **Given** User A owns credential `C1`, **When** User B requests `GET /api/credentials/C1`, `POST /api/credentials/C1/reveal`, `PATCH /api/credentials/C1`, or `DELETE /api/credentials/C1`, **Then** the backend denies access (`404` or `403` consistently) without returning data or mutating `C1`.
- **AC-10 (Masked Default & Audited Reveal/Copy)**: **Given** User A views credential `C1` in the React/MUI detail view, **When** the page loads, **Then** secret fields render masked (`••••••••`) with no plaintext secret fetched yet; **And When** User A clicks `Reveal`, **Then** the UI fetches `POST /api/credentials/C1/reveal`, emits `CREDENTIAL_REVEALED`, displays the secret, and automatically re-masks it after the configured timeout.
- **AC-11 (Clipboard Auto-Clear)**: **Given** User A clicks `Copy` on a secret field, **When** the secret is copied to the clipboard, **Then** an audit event (`CREDENTIAL_COPIED`) is recorded, an accessible confirmation notice appears, and the clipboard clear timer clears/overwrites the copied value after the configured timeout.
- **AC-12 (Password Reset Preserves Encrypted Vault)**: **Given** User A has stored encrypted credentials and completes a valid password reset (`FR-5`), **When** User A logs in with the new password, **Then** all prior refresh sessions are invalidated and User A can still reveal and decrypt all previously stored credentials.

## 7. Open Questions & Missing Information

- All major security and business decisions were resolved via the Clarification Gate (`A1`–`A6`).
- Operational defaults (access JWT TTL, refresh token TTL, auto-remask seconds, clipboard auto-clear seconds, rate-limit thresholds) will be proposed as configurable environment/application constants in Phase 3 Technical Design for final confirmation.
