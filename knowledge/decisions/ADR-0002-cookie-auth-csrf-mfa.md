# ADR-0002: Dual HTTP-Only Cookie Auth, CSRF Protection & Optional TOTP MFA

- **Status**: `Accepted`
- **Date**: `2026-12-25`
- **Deciders**: Stakeholder (`A4`), `solution-architect`
- **Related Requirements**: `REQ-0001` (`FR-1`..`FR-5`, `FR-11`, `FR-12`, `NFR-3`, `NFR-4`)

## Context

The system requires HTTP-only JWT cookie authentication to prevent XSS token exfiltration from `localStorage`/`sessionStorage`, while supporting self-registration, safe session continuation, CSRF defense, and optional multi-factor authentication.

## Decision

- Issue **dual HTTP-only cookies**: a short-lived access JWT cookie and a rotating opaque/signed refresh token cookie whose cryptographic hash and `familyId` are stored in PostgreSQL (`refresh_tokens`).
- Enforce **refresh token rotation with reuse detection**: consuming a previously rotated refresh token immediately revokes the entire `familyId` and emits an `AUTH_TOKEN_REUSE_DETECTED` audit event.
- Enforce **CSRF protection** on all state-changing cookie-authenticated requests via `SameSite` cookie policy, strict CORS + Origin check, and double-submit CSRF token validation (`X-CSRF-Token`).
- Support **optional TOTP MFA**: when enabled on a user account, `/login` issues an intermediate short-lived MFA challenge cookie/token rather than full session cookies until TOTP or a hashed recovery code is verified.

## Alternatives Considered

1. **Single long-lived HTTP-only JWT cookie**: Simpler, but cannot easily revoke stolen sessions before expiry.
2. **Bearer tokens in `Authorization` header + `localStorage`**: Immune to CSRF, but vulnerable to XSS token theft and violates the required HTTP-only JWT cookie architecture.

## Consequences

- **Positive**: Eliminates token exposure to JS/XSS, limits blast radius of stolen tokens via short access TTL + family revocation, and protects mutating endpoints from CSRF.
- **Negative / Tradeoffs**: Frontend and backend must coordinate CSRF token exchange and transparent 401 refresh retry queueing; requires DB lookup on `/refresh`.
- **Migration / Follow-up**: Specify exact cookie names, `Path`, TTLs, and NestJS guard ordering (`RateLimit -> CSRF -> JWT`) in Phase 3 Technical Design.
