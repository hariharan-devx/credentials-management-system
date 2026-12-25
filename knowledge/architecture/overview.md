# Architecture Discovery & Target Architecture

- **Scope / System**: Credentials Management System (Personal Secrets & API Credentials Vault)
- **Related Requirement**: `REQ-0001`
- **Architect**: `solution-architect`

## 1. Current Architecture Snapshot

Observed directly in `/home/hariharan/Hariharan/learning/credentials-management-system`:

- **Repository Layout**: Empty greenfield workspace (no existing code, manifests, or migrations).
- **Target Monorepo Layout (`A6`)**: `pnpm` workspaces (`apps/web`, `apps/api`, `packages/shared`).
- **Frontend (Target)**: React + TypeScript + MUI, cookie-authenticated (`credentials: 'include'`) with CSRF header handling and masked-by-default secret rendering.
- **Backend (Target)**: NestJS + Zod validation + global Auth/CSRF/Rate-Limit guards + AES-256-GCM envelope encryption service.
- **Database (Target)**: PostgreSQL + Drizzle ORM + `drizzle-kit` migrations.
- **Authentication & Isolation (Target)**: Dual HTTP-only cookies (short-lived access JWT + rotating refresh token), optional TOTP MFA, strict per-user `userId` ownership isolation (`A1`, `A4`).
- **External Integrations**: None for MVP (password reset delivery abstracted behind a mailer interface for local/dev vs. SMTP).
- **Deployment & Runtime**: Environment-validated configuration (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `VAULT_KEK_*`, `CORS_ORIGIN`, `COOKIE_SECURE`) + Docker Compose for local PostgreSQL.

## 2. Target Architecture & Data Flow

```mermaid
flowchart LR
    User["User Browser\n(React + TS + MUI)"] -->|HTTPS + HTTP-only Cookies + X-CSRF-Token| API["NestJS API\n(apps/api)"]
    Shared["Shared Zod Contracts\n(packages/shared)"] -.-> User
    Shared -.-> API

    subgraph API_Layers["apps/api Trust Boundaries"]
        Guards["CSRF + RateLimit + JwtAuthGuard"]
        Validation["ZodValidationPipe (.strict)"]
        AuthSvc["Auth & MFA Service\n(Argon2id, Token Rotation, TOTP)"]
        VaultSvc["Credentials Service\n(userId Ownership Enforcement)"]
        CryptoSvc["Envelope Crypto Service\n(AES-256-GCM DEK/KEK)"]
        AuditSvc["Audit Service\n(Redacted Immutable Events)"]
        Guards --> Validation --> AuthSvc
        Guards --> Validation --> VaultSvc
        VaultSvc --> CryptoSvc
        AuthSvc --> AuditSvc
        VaultSvc --> AuditSvc
    end

    API_Layers -->|Drizzle ORM / SQL Transactions| PG[("PostgreSQL\nusers, refresh_tokens,\ncredentials, audit_logs")]
    KEK["Server KEK / Master Key\n(Env / KMS, keyVersion)"] -.-> CryptoSvc
```

### Secret Reveal Trust Flow

```mermaid
sequenceDiagram
    participant UI as React/MUI UI
    participant API as NestJS CredentialsController
    participant Auth as JwtAuthGuard + CsrfGuard
    participant Vault as CredentialsService + CryptoService
    participant DB as PostgreSQL

    UI->>API: GET /api/credentials (cookies)
    API->>Auth: Verify access JWT
    API->>DB: SELECT metadata WHERE user_id = authUser.id
    DB-->>UI: Paginated metadata only (no secrets)

    Note over UI: Secret rendered masked by default
    UI->>API: POST /api/credentials/:id/reveal (cookies + X-CSRF-Token)
    API->>Auth: Verify access JWT + CSRF
    API->>Vault: Find WHERE id = :id AND user_id = authUser.id
    Vault->>DB: Transaction: read encrypted payload + insert CREDENTIAL_REVEALED audit log
    Vault->>Vault: Unwrap DEK with KEK -> AES-256-GCM decrypt
    Vault-->>UI: 200 { payload } (auto-remask / clipboard clear timers start in UI)
```

## 3. Architectural Constraints & Non-Functional Tradeoffs

- **Consistency & Transactions**: Refresh token rotation (revoking old token + inserting new token + detecting reuse), password reset + session revocation, and credential mutations + audit log writes MUST run in PostgreSQL ACID transactions (`db.transaction`).
- **Security Boundaries**:
  - **No client-side token storage**: Access and refresh JWTs/tokens live exclusively in `HttpOnly` cookies; browser JavaScript only handles non-sensitive CSRF double-submit token and in-memory revealed secret strings cleared on timer/unmount.
  - **Envelope Encryption Tradeoff (`ADR-0001`)**: Server-side AES-256-GCM envelope encryption allows password reset without losing secrets (`FR-5`) and supports future KEK rotation via `keyVersion`, at the cost of trusting the API runtime and KEK storage boundary (unlike client-side zero-knowledge E2EE).
  - **Per-User Ownership Boundary**: No cross-user sharing exists; every repository query on `credentials` must take `userId` as a mandatory parameter.
- **Backward Compatibility**: Greenfield v1 schema and `/api/v1` (or `/api`) routes; envelope encryption includes `keyVersion` on each credential row to support zero-downtime KEK rotation later.

## 4. ADRs Created or Updated

- [ADR-0001: Server-Side Envelope Encryption for Credential Payloads](../decisions/ADR-0001-envelope-encryption.md)
- [ADR-0002: Dual HTTP-Only Cookie Auth, CSRF Protection & Optional TOTP MFA](../decisions/ADR-0002-cookie-auth-csrf-mfa.md)
- [ADR-0003: Monorepo Layout & Personal Vault Ownership Isolation](../decisions/ADR-0003-monorepo-and-personal-vault-isolation.md)
