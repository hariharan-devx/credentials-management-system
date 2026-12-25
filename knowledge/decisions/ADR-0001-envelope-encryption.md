# ADR-0001: Server-Side Envelope Encryption for Credential Payloads

- **Status**: `Accepted`
- **Date**: `2026-12-25`
- **Deciders**: Stakeholder (`A2`), `solution-architect`
- **Related Requirements**: `REQ-0001` (`FR-5`, `FR-7`, `FR-10`, `NFR-1`)

## Context

The credentials vault stores sensitive API keys, login passwords, OAuth2 client secrets, and `.env`/key-value bundles in PostgreSQL. Stored secrets must remain confidential at rest even if database backups or read-only DB access are compromised, while still allowing account password resets without data loss.

## Decision

Use **server-side envelope encryption** with `AES-256-GCM`:
- Each credential encryption operation generates a fresh 256-bit Data Encryption Key (DEK) and 96-bit IV via CSPRNG.
- The serialized secret payload is encrypted with the DEK (`ciphertext`, `iv`, `authTag`, bound with AAD such as `userId` and `credentialId`/`type` to prevent ciphertext swapping).
- The DEK is wrapped (encrypted) with a server-side Key Encryption Key (KEK) identified by `keyVersion` (`AES-256-GCM`), storing `wrappedDek`, `dekIv`, `dekAuthTag`, and `keyVersion`.

## Alternatives Considered

1. **Client-Side Zero-Knowledge E2EE**: Browser derives encryption key from master passphrase. Strongest zero-trust server guarantee, but forgotten passwords cause permanent secret loss unless complex recovery keys are managed, and server-side validation/rotation is restricted.
2. **Single Static Server Key (Direct AES-GCM without DEKs)**: Simpler implementation, but rotating the master key requires immediate re-encryption of every row in the database.

## Consequences

- **Positive**: Supports password reset (`FR-5`), per-record cryptographic isolation, AAD binding against cross-record ciphertext substitution, and incremental KEK rotation via `keyVersion`.
- **Negative / Tradeoffs**: Server runtime has temporary plaintext access during encrypt/decrypt operations and requires strict KEK secret management, memory/log redaction, and explicit reveal endpoints.
- **Migration / Follow-up**: Define KEK env/KMS loading and key-version map in Phase 3 Technical Design.
