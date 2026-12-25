# Technical Design Document

- **Feature / Change**: Personal Credentials & Secrets Vault (`REQ-0001`)
- **Requirement ID**: `REQ-0001`
- **Status**: `Approved`

---

## 1. API Contracts

All API routes are prefixed with `/api/v1`. Request bodies and query params are validated by `ZodValidationPipe` using `.strict()` schemas from `packages/shared` (unknown fields rejected with `400`). All state-changing routes (`POST`, `PUT`, `PATCH`, `DELETE`) require `CsrfGuard` (`X-CSRF-Token` matching `vault_csrf` cookie + allowed `Origin`/`Referer`).

### Standard Error Envelope
```json
{
  "error": {
    "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | RATE_LIMITED | INTERNAL_ERROR",
    "message": "Sanitized human-readable summary",
    "details": [{ "path": "payload.apiKey", "message": "Required" }],
    "requestId": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```

### Cookie & CSRF Contract

| Cookie Name | Flags | Path | TTL | Purpose |
| --- | --- | --- | --- | --- |
| `vault_access` | `HttpOnly`, `SameSite=Lax`, `Secure` (prod) | `/api` | `900s` (15m, env `JWT_ACCESS_TTL_SECONDS`) | Signed JWT (`{ sub, type: "access", jti, iat, exp }`) |
| `vault_refresh` | `HttpOnly`, `SameSite=Lax`, `Secure` (prod) | `/api/v1/auth` | `604800s` (7d, env `JWT_REFRESH_TTL_SECONDS`) | Rotating opaque token (`<id>.<secret>`); SHA-256 hash stored in `refresh_tokens` |
| `vault_mfa_challenge` | `HttpOnly`, `SameSite=Lax`, `Secure` (prod) | `/api/v1/auth/mfa` | `300s` (5m) | Signed JWT (`{ sub, type: "mfa_pending", jti, iat, exp }`) issued when MFA is required |
| `vault_csrf` | `SameSite=Lax`, `Secure` (prod), readable by JS | `/` | Session / synced with auth | Double-submit CSPRNG token mirrored in `X-CSRF-Token` header |

### Auth & MFA Endpoints

#### `GET /api/v1/auth/csrf`
- **Auth & Authorization**: Public.
- **Response (`200`)**: Sets `vault_csrf` cookie and returns `{ "csrfToken": "<token>" }`.

#### `POST /api/v1/auth/register`
- **Auth & Authorization**: Public + `CsrfGuard` + RateLimit (`5 req / min / IP`).
- **Request Schema**: `{ "email": "string (email, max 255)", "password": "string (12..128, upper+lower+digit+symbol)" }`
- **Response (`201`)**: Sets `vault_access`, `vault_refresh`, `vault_csrf` cookies; returns:
  ```json
  { "user": { "id": "uuid", "email": "user@example.com", "mfaEnabled": false, "createdAt": "iso8601" } }
  ```
- **Error Responses**: `400 VALIDATION_ERROR`, `403 FORBIDDEN` (CSRF), `409 CONFLICT`, `429 RATE_LIMITED`.

#### `POST /api/v1/auth/login`
- **Auth & Authorization**: Public + `CsrfGuard` + RateLimit (`10 req / 15m / IP+email`).
- **Request Schema**: `{ "email": "string", "password": "string" }`
- **Response (`200`)**:
  - When `mfaEnabled === false`: sets `vault_access` + `vault_refresh` + rotated `vault_csrf`, returns `{ "mfaRequired": false, "user": { "id": "uuid", "email": "...", "mfaEnabled": false, "createdAt": "iso8601" } }`.
  - When `mfaEnabled === true`: sets `vault_mfa_challenge`, returns `{ "mfaRequired": true }`.
- **Error Responses**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED`.

#### `POST /api/v1/auth/mfa/login-verify`
- **Auth & Authorization**: Requires valid `vault_mfa_challenge` cookie + `CsrfGuard` + RateLimit (`5 req / 5m`).
- **Request Schema**: `{ "code": "string (6-digit TOTP or recovery code)" }`
- **Response (`200`)**: Clears `vault_mfa_challenge`, issues `vault_access` + `vault_refresh`, returns `{ "user": { "id": "uuid", "email": "...", "mfaEnabled": true, "createdAt": "iso8601" } }`.
- **Error Responses**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED`.

#### `POST /api/v1/auth/refresh`
- **Auth & Authorization**: Requires `vault_refresh` cookie + `CsrfGuard` + RateLimit.
- **Request Schema**: `{}` (empty or omitted).
- **Behavior**: Inside DB transaction (`SELECT ... FOR UPDATE` on `refresh_tokens` by `tokenHash`), rotates `R1 -> R2` within the same `familyId`. If `R1.revokedAt !== null`, revokes **all** tokens in `familyId`, logs `AUTH_TOKEN_REUSE_DETECTED`, clears cookies, and returns `401`.
- **Response (`200`)**: Sets rotated `vault_access` + `vault_refresh` cookies; returns `{ "ok": true }`.
- **Error Responses**: `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED`.

#### `POST /api/v1/auth/logout`
- **Auth & Authorization**: Optional `vault_access` / `vault_refresh` + `CsrfGuard`.
- **Response (`200`)**: Revokes token family if refresh token present, clears auth cookies, logs `AUTH_LOGOUT`, returns `{ "ok": true }`.

#### `GET /api/v1/auth/me`
- **Auth & Authorization**: `JwtAuthGuard` (`vault_access`).
- **Response (`200`)**: `{ "user": { "id": "uuid", "email": "...", "mfaEnabled": true, "createdAt": "iso8601" } }`.

#### `POST /api/v1/auth/password-reset/request`
- **Auth & Authorization**: Public + `CsrfGuard` + RateLimit (`5 req / 15m`).
- **Request Schema**: `{ "email": "string (email)" }`
- **Response (`202`)**: Always returns `{ "message": "If an account exists, password reset instructions have been issued." }` (never returns reset token in HTTP body; dispatches via `MailerPort`).

#### `POST /api/v1/auth/password-reset/confirm`
- **Auth & Authorization**: Public + `CsrfGuard` + RateLimit (`5 req / 15m`).
- **Request Schema**: `{ "token": "string (min 32)", "newPassword": "string (12..128)" }`
- **Response (`200`)**: `{ "ok": true }` (updates Argon2id hash, marks reset token used, revokes all active `refresh_tokens` for user; encrypted credentials remain decryptable via server KEK).

#### `POST /api/v1/auth/mfa/enroll` | `POST /api/v1/auth/mfa/activate` | `POST /api/v1/auth/mfa/disable`
- **Auth & Authorization**: `JwtAuthGuard` + `CsrfGuard` + RateLimit.
- `enroll` req `{ "currentPassword": "string" }` -> `200 { "otpauthUri": "otpauth://...", "manualEntryKey": "BASE32" }`.
- `activate` req `{ "totpCode": "string (6 digits)" }` -> `200 { "recoveryCodes": ["XXXX-XXXX", ...] }` (returned once).
- `disable` req `{ "currentPassword": "string", "code": "string" }` -> `200 { "mfaEnabled": false }`.

### Credentials Vault Endpoints

All credential endpoints require `JwtAuthGuard`. Every query and mutation scopes by `userId = req.user.id`.

#### Typed Credential Discriminated Union (`packages/shared`)
- `API_KEY`: `{ "type": "API_KEY", "name": "...", "description?": "...", "tags?": ["..."], "payload": { "apiKey": "string (1..8192)", "prefix?": "string (max 64)" } }`
- `LOGIN`: `{ "type": "LOGIN", "name": "...", "description?": "...", "tags?": ["..."], "payload": { "username": "string (1..320)", "password": "string (1..4096)", "url?": "string (http/https URL, max 2048)" } }`
- `OAUTH2_CLIENT`: `{ "type": "OAUTH2_CLIENT", "name": "...", "description?": "...", "tags?": ["..."], "payload": { "clientId": "string (1..512)", "clientSecret": "string (1..4096)", "tokenUrl": "string (http/https URL)", "scopes": ["string"] } }`
- `KV_BUNDLE`: `{ "type": "KV_BUNDLE", "name": "...", "description?": "...", "tags?": ["..."], "payload": { "entries": [{ "key": "string (1..128)", "value": "string (0..8192)" }] } }`

#### `GET /api/v1/credentials`
- **Auth & Authorization**: `JwtAuthGuard` (`WHERE user_id = authUser.id`).
- **Query Schema**: `{ "page": 1, "limit": 20 (max 50), "type?": "API_KEY|LOGIN|OAUTH2_CLIENT|KV_BUNDLE", "q?": "string (max 100)", "tag?": "string (max 32)" }`
- **Response (`200`)**:
  ```json
  {
    "items": [
      {
        "id": "uuid",
        "type": "API_KEY",
        "name": "Stripe Production",
        "description": "Billing API key",
        "tags": ["prod", "payments"],
        "maskedPreview": "••••9f2a",
        "createdAt": "iso8601",
        "updatedAt": "iso8601"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
  ```

#### `POST /api/v1/credentials`
- **Auth & Authorization**: `JwtAuthGuard` + `CsrfGuard`.
- **Request Schema**: Discriminated union above (`.strict()`).
- **Response (`201`)**: `{ "credential": CredentialMetadata }` (omits plaintext payload & cryptographic columns).

#### `GET /api/v1/credentials/:id`
- **Auth & Authorization**: `JwtAuthGuard` (`WHERE id = :id AND user_id = authUser.id`).
- **Response (`200`)**: `{ "credential": CredentialMetadata }` (`404 NOT_FOUND` if missing or owned by another user).

#### `PATCH /api/v1/credentials/:id`
- **Auth & Authorization**: `JwtAuthGuard` + `CsrfGuard` (`WHERE id = :id AND user_id = authUser.id`).
- **Request Schema**: `{ "name?": "...", "description?": "...|null", "tags?": ["..."], "payload?": "<validated against stored credential.type>" }` (`.strict()`).
- **Response (`200`)**: `{ "credential": CredentialMetadata }`.

#### `DELETE /api/v1/credentials/:id`
- **Auth & Authorization**: `JwtAuthGuard` + `CsrfGuard` (`WHERE id = :id AND user_id = authUser.id`).
- **Response (`200`)**: `{ "deleted": true, "id": "uuid" }`.

#### `POST /api/v1/credentials/:id/reveal`
- **Auth & Authorization**: `JwtAuthGuard` + `CsrfGuard` + RateLimit (`30 req / min / user`) + `WHERE id = :id AND user_id = authUser.id`.
- **Request Schema**: `{ "intent?": "reveal" | "copy" }` (defaults to `"reveal"`).
- **Response Headers**: `Cache-Control: no-store`, `Pragma: no-cache`.
- **Response (`200`)**: `{ "id": "uuid", "type": "API_KEY", "payload": { ... } }`.
- **Audit**: Transactionally inserts `CREDENTIAL_REVEALED` (or `CREDENTIAL_COPIED` when `intent === "copy"`).

#### `GET /api/v1/health`
- **Auth & Authorization**: Public.
- **Response (`200`)**: `{ "status": "ok", "database": "up" }`.

---

## 2. Database & Migration Design (PostgreSQL + Drizzle ORM)

### Tables & Columns (`apps/api/src/db/schema/`)

1. **`users`**
   - `id`: `uuid` PK
   - `email`: `varchar(255)` NOT NULL UNIQUE
   - `password_hash`: `text` NOT NULL
   - `mfa_enabled`: `boolean` NOT NULL DEFAULT `false`
   - `mfa_secret_encrypted`: `text` NULL (envelope-encrypted JSON/packed blob with `key_version`)
   - `created_at`, `updated_at`: `timestamptz` NOT NULL DEFAULT `now()`

2. **`refresh_tokens`**
   - `id`: `uuid` PK
   - `user_id`: `uuid` NOT NULL FK -> `users.id` (`ON DELETE CASCADE`)
   - `family_id`: `uuid` NOT NULL
   - `token_hash`: `varchar(64)` NOT NULL UNIQUE
   - `expires_at`: `timestamptz` NOT NULL
   - `revoked_at`: `timestamptz` NULL
   - `replaced_by_id`: `uuid` NULL
   - `created_at`: `timestamptz` NOT NULL DEFAULT `now()`
   - Indexes: `idx_refresh_tokens_user` (`user_id`), `idx_refresh_tokens_family` (`family_id`)

3. **`mfa_recovery_codes`**
   - `id`: `uuid` PK
   - `user_id`: `uuid` NOT NULL FK -> `users.id` (`ON DELETE CASCADE`)
   - `code_hash`: `varchar(64)` NOT NULL
   - `used_at`: `timestamptz` NULL
   - `created_at`: `timestamptz` NOT NULL DEFAULT `now()`
   - Index: `idx_mfa_recovery_user_unused` (`user_id`, `used_at`)

4. **`password_reset_tokens`**
   - `id`: `uuid` PK
   - `user_id`: `uuid` NOT NULL FK -> `users.id` (`ON DELETE CASCADE`)
   - `token_hash`: `varchar(64)` NOT NULL UNIQUE
   - `expires_at`: `timestamptz` NOT NULL
   - `used_at`: `timestamptz` NULL
   - `created_at`: `timestamptz` NOT NULL DEFAULT `now()`
   - Index: `idx_password_reset_user` (`user_id`)

5. **`credentials`**
   - `id`: `uuid` PK (application-generated UUIDv4 prior to `INSERT` for AAD binding)
   - `user_id`: `uuid` NOT NULL FK -> `users.id` (`ON DELETE CASCADE`)
   - `type`: PostgreSQL enum `credential_type` (`'API_KEY'`, `'LOGIN'`, `'OAUTH2_CLIENT'`, `'KV_BUNDLE'`) NOT NULL
   - `name`: `varchar(120)` NOT NULL
   - `description`: `varchar(500)` NULL
   - `tags`: `text[]` NOT NULL DEFAULT `'{}'::text[]`
   - `masked_preview`: `varchar(64)` NOT NULL (non-secret hint only, e.g., last 4 chars of API key, username, clientId prefix, or `"N keys"`)
   - `ciphertext`: `text` NOT NULL
   - `iv`: `varchar(32)` NOT NULL
   - `auth_tag`: `varchar(32)` NOT NULL
   - `wrapped_dek`: `text` NOT NULL
   - `dek_iv`: `varchar(32)` NOT NULL
   - `dek_auth_tag`: `varchar(32)` NOT NULL
   - `key_version`: `integer` NOT NULL
   - `created_at`, `updated_at`: `timestamptz` NOT NULL DEFAULT `now()`
   - Indexes: `idx_credentials_user_updated` (`user_id`, `updated_at DESC`), `idx_credentials_user_type` (`user_id`, `type`), `idx_credentials_tags_gin` (`GIN (tags)`)

6. **`audit_logs`**
   - `id`: `uuid` PK
   - `user_id`: `uuid` NULL FK -> `users.id` (`ON DELETE SET NULL`)
   - `action`: `varchar(64)` NOT NULL
   - `target_type`: `varchar(32)` NOT NULL
   - `target_id`: `uuid` NULL
   - `outcome`: `varchar(16)` NOT NULL
   - `ip_address`: `varchar(64)` NULL
   - `user_agent`: `varchar(256)` NULL
   - `metadata_json`: `jsonb` NOT NULL DEFAULT `'{}'::jsonb`
   - `created_at`: `timestamptz` NOT NULL DEFAULT `now()`
   - Index: `idx_audit_logs_user_created` (`user_id`, `created_at DESC`)

### Migration Strategy
- Initial greenfield migration (`0001_initial_vault_schema.sql`) generated via `drizzle-kit generate` and applied via `drizzle-kit migrate`.
- Post-MVP schema updates must follow **expand-and-contract** (nullable/defaulted additions first, backfill, then constraints) and forward-fix migrations.

---

## 3. Crypto Key-Versioning & Backend Module Design

### Crypto Key-Versioning Configuration (`apps/api/src/config/env.schema.ts` + `CryptoService`)
- **Environment Variables** (validated at boot via Zod; app refuses to start if invalid):
  - `VAULT_KEK_ACTIVE_VERSION`: positive integer (e.g., `1`).
  - `VAULT_KEK_KEYS_JSON`: JSON object mapping version string to base64-encoded 32-byte (256-bit) key, e.g. `{"1":"<base64-32-bytes>"}`.
  - Operational constants (with defaults):
    - `JWT_ACCESS_TTL_SECONDS` (default `900`)
    - `JWT_REFRESH_TTL_SECONDS` (default `604800`)
    - `UI_REVEAL_TIMEOUT_SECONDS` (default `30`, exposed safely via `/health` or frontend env `VITE_REVEAL_TIMEOUT_SECONDS`)
- **Envelope Encryption Invariants**:
  1. Generate `dek = randomBytes(32)` and `iv = randomBytes(12)` per write.
  2. Encrypt UTF-8 JSON payload with `aes-256-gcm` using `dek`, `iv`, and AAD = `userId:credentialId:type:keyVersion`.
  3. Wrap `dek` with `kek = kekMap.get(activeVersion)` using `aes-256-gcm`, fresh `dekIv = randomBytes(12)`, and AAD = `userId:dek:keyVersion`.
  4. Zero `dek` buffer (`dek.fill(0)`) in a `finally` block after encrypt/decrypt.
  5. Decryption looks up `kekMap.get(row.keyVersion)` so existing records remain readable after rotating `VAULT_KEK_ACTIVE_VERSION`.

### NestJS Module & Guard Architecture (`apps/api/src/`)
- **Guard Execution Order**: `ThrottlerGuard` (rate limit) -> `CsrfGuard` (state-changing routes) -> `JwtAuthGuard` (protected routes).
- **Modules**:
  - `config/`: Zod-validated env config service.
  - `db/`: Drizzle client + transaction helper (`db.transaction`).
  - `common/`: `ZodValidationPipe`, `RedactingExceptionFilter`, `RedactingLogger`, `CsrfGuard`, `@CurrentUser()` decorator.
  - `modules/crypto/`: `CryptoService` (AES-256-GCM envelope encrypt/decrypt, TOTP secret encryption, `timingSafeEqual` helpers).
  - `modules/audit/`: `AuditService` (`record(txOrDb, event)` with strict key-redaction allowlist).
  - `modules/auth/`: `AuthController`, `AuthService`, `MfaService`, `MailerPort` (dev console adapter + SMTP adapter), `JwtAuthGuard`.
  - `modules/credentials/`: `CredentialsController`, `CredentialsService`, `CredentialsRepository` (every method mandates `userId` parameter).

---

## 4. Frontend Design (`apps/web/src/`)

### Routes & Components
- **Public Auth Routes** (`/login`, `/register`, `/mfa-verify`, `/forgot-password`, `/reset-password`):
  - React Hook Form + Zod resolver importing schemas from `@vault/shared`.
  - Password visibility toggle with accessible `aria-label`.
- **Protected Vault Routes** (wrapped in `AuthGuard` using `GET /api/v1/auth/me`):
  - `/vault` (`VaultDashboardPage`): Search bar (`q`), `CredentialType` filter chips, tag filter, MUI `Table`/card grid, pagination controls, `+ New Credential` button.
  - Credential Create/Edit Dialog (`CredentialFormDialog`): Dynamic form fields driven by selected `type` (`API_KEY`, `LOGIN`, `OAUTH2_CLIENT`, `KV_BUNDLE`), supporting multi-row key/value editor for `KV_BUNDLE`.
  - Credential Detail Drawer/View (`CredentialDetailView`):
    - Renders non-secret metadata + **masked** secret fields (`••••••••••••`) by default.
    - `Reveal` button calls `POST /api/v1/credentials/:id/reveal` (`{ intent: "reveal" }`), displays plaintext in component state only, starts a visible countdown timer (default `30s`) that wipes state and re-masks on expiry, unmount, or `visibilitychange` (`hidden`).
    - `Copy` button calls `POST /api/v1/credentials/:id/reveal` (`{ intent: "copy" }`), writes to `navigator.clipboard`, announces `"Copied to clipboard; clearing in 30s"` via `aria-live="polite"`, and overwrites clipboard with `""` after timeout (gracefully handling browser focus restrictions with fallback notice).
    - `Delete` confirmation `Dialog` requiring explicit confirm click.
  - `/settings/security` (`SecuritySettingsPage`): Enable TOTP MFA (QR code + manual key + one-time recovery codes modal with acknowledge checkbox), Disable MFA modal.

### State & Error Matrix
- Every async view implements: `loading` (MUI `Skeleton`), `empty` (actionable CTA), `validation_error` (inline field messages), `api_error` (MUI `Alert` + retry), and `success`.
- **API Client (`apps/web/src/api/client.ts`)**: `fetch` with `credentials: 'include'`, reads `vault_csrf` cookie into `X-CSRF-Token`, bootstraps `/auth/csrf` if missing, and uses a single-flight promise lock on `401` to call `POST /api/v1/auth/refresh` once before retrying queued requests.

### Accessibility (`NFR-8`)
- All icon-only actions (`Reveal`, `Hide`, `Copy`, `Edit`, `Delete`) have explicit `aria-label`s referencing the field/credential name.
- Form inputs associate `aria-describedby` with helper/error text; dialogs manage focus trap and Escape-to-close via MUI `Dialog`.
- Screen-reader `aria-live="polite"` status region announces copy confirmation, auto-remask, and clipboard clear events.

---

## 5. Security & Edge Cases Checklist

- [x] Object-level ownership (IDOR/BOLA) enforced in `CredentialsRepository` (`AND(eq(id), eq(userId))`)
- [x] Mass assignment prevented via Zod `.strict()` schemas in `packages/shared`
- [x] Refresh token replay detected via `familyId` revocation inside `SELECT ... FOR UPDATE` transaction
- [x] `Cache-Control: no-store` on `/reveal` and `/auth/*` responses
- [x] Sensitive fields (`password`, `secret`, `token`, `dek`, `kek`, `cookie`, `authorization`) redacted in logger, audit metadata, and exception filter
- [x] Plaintext secrets never returned in list/get metadata endpoints or persisted in browser storage
