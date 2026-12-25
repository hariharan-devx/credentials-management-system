# ADR-0003: Monorepo Layout & Personal Vault Ownership Isolation

- **Status**: `Accepted`
- **Date**: `2026-12-25`
- **Deciders**: Stakeholder (`A1`, `A5`, `A6`), `solution-architect`
- **Related Requirements**: `REQ-0001` (`FR-6`, `FR-8`, `FR-9`, `FR-10`, `NFR-2`, `NFR-6`)

## Context

The project pairs a React + TypeScript + MUI frontend with a NestJS + Zod + PostgreSQL + Drizzle backend, operating as a personal single-user vault where typed credential schemas and API validation must stay strictly aligned.

## Decision

- Organize the repository as a **`pnpm` workspace monorepo**:
  - `apps/web`: React + TypeScript + MUI frontend.
  - `apps/api`: NestJS + Zod + Drizzle ORM + PostgreSQL backend.
  - `packages/shared`: Shared Zod schemas (including discriminated unions for `API_KEY`, `LOGIN`, `OAUTH2_CLIENT`, `KV_BUNDLE`) and inferred TypeScript types.
- Enforce **strict single-user ownership isolation**: every `credentials` row belongs to exactly one `user_id`, and all repository read/reveal/update/delete queries mandate `user_id = authUser.id`.
- Enforce **metadata/secret separation**: list endpoints return metadata only; plaintext decryption occurs only in the dedicated audited `Reveal` endpoint, and the UI masks secrets by default with auto-remask and clipboard-clear timers.

## Alternatives Considered

1. **Separate `frontend/` and `backend/` repos/packages without `packages/shared`**: Causes duplicate Zod/TS validation definitions that drift over time.
2. **Multi-tenant Organization/Team RBAC**: Adds org memberships, role tables, and team key-sharing complexity not required by the personal vault requirement (`A1`).

## Consequences

- **Positive**: Single source of truth for Zod schemas between NestJS validation and React/MUI forms; minimal, auditable security model with clear anti-IDOR invariants.
- **Negative / Tradeoffs**: Workspace build ordering must ensure `packages/shared` builds/resolves cleanly for both `apps/web` and `apps/api`.
- **Migration / Follow-up**: Define exact workspace package scripts, TypeScript project references, and module boundaries in Phase 3 Technical Design.
