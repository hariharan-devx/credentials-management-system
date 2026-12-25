# Database Summary

- **Engine**: PostgreSQL (target)
- **ORM / Migrations**: Drizzle ORM + `drizzle-kit` (target)
- **Current State**: Greenfield — no database schema or migration files exist in the repository yet (verified on `2026-12-25`). Target schema designed in [REQ-0001-technical-design.md](../design/REQ-0001-technical-design.md).

## Planned Core Tables (Phase 3 Design)

| Table | Purpose | Key Isolation / Security Columns |
| --- | --- | --- |
| `users` | Registered vault owners and MFA configuration | `id` (UUID PK), `email` (unique), `password_hash` (Argon2id), `mfa_enabled`, `mfa_secret_encrypted` |
| `refresh_tokens` | Rotating session tokens & replay detection | `id`, `user_id` (FK -> `users.id`), `family_id`, `token_hash` (unique SHA-256), `expires_at`, `revoked_at`, `replaced_by_id` |
| `mfa_recovery_codes` | Single-use hashed MFA recovery codes | `id`, `user_id` (FK -> `users.id`), `code_hash`, `used_at` |
| `password_reset_tokens` | Single-use hashed password reset tokens | `id`, `user_id` (FK -> `users.id`), `token_hash` (unique SHA-256), `expires_at`, `used_at` |
| `credentials` | Metadata + envelope-encrypted secret payloads | `id`, `user_id` (FK -> `users.id`), `type` (`credential_type`), `name`, `masked_preview`, `ciphertext`, `iv`, `auth_tag`, `wrapped_dek`, `dek_iv`, `dek_auth_tag`, `key_version` |
| `audit_logs` | Immutable security & secret-access trail | `id`, `user_id` (nullable FK), `action`, `target_type`, `target_id`, `outcome`, `ip_address`, `user_agent`, `metadata_json` (redacted), `created_at` |
