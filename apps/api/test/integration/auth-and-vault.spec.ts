import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { desc, eq, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorEnvelopeSchema, CredentialMetadataSchema, UserDtoSchema } from '@vault/shared';
import { AppModule } from '../../src/app.module';
import { type VaultDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { auditLogs, credentials, refreshTokens, users } from '../../src/db/schema';
import { configureHttpApp } from '../../src/main';
import { DevInMemoryMailer } from '../../src/modules/auth/mailer.port';
import { VAULT_DB } from '../../src/modules/database/database.module';

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://vault:vault_dev_password@127.0.0.1:55432/vault_db';

const KEK_V1 = randomBytes(32).toString('base64');
const KEK_V2 = randomBytes(32).toString('base64');

function buildTestEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    DATABASE_URL: TEST_DB_URL,
    NODE_ENV: 'test',
    PORT: '3001',
    CORS_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: 'false',
    JWT_ACCESS_SECRET: 'integration-test-jwt-secret-key-with-plenty-of-length',
    JWT_ACCESS_TTL_SECONDS: '900',
    JWT_REFRESH_TTL_SECONDS: '604800',
    VAULT_KEK_ACTIVE_VERSION: '1',
    VAULT_KEK_KEYS_JSON: JSON.stringify({ '1': KEK_V1, '2': KEK_V2 }),
    ...overrides,
  };
}

function extractCookieValue(setCookieHeaders: string[] | string | undefined, name: string): string | undefined {
  if (!setCookieHeaders) return undefined;
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const raw of list) {
    const firstPart = raw.split(';')[0] ?? '';
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex > 0 && firstPart.slice(0, eqIndex) === name) {
      return decodeURIComponent(firstPart.slice(eqIndex + 1));
    }
  }
  return undefined;
}

describe('Vault API Integration (Auth, MFA, CSRF, Crypto, Vault CRUD, Anti-IDOR, Audit)', () => {
  let app: INestApplication;
  let db: VaultDatabase;
  let mailer: DevInMemoryMailer;
  let throttlerStorage: ThrottlerStorageService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(buildTestEnv())],
    }).compile();

    app = moduleRef.createNestApplication();
    configureHttpApp(app);
    await app.init();

    db = app.get<VaultDatabase>(VAULT_DB);
    mailer = app.get(DevInMemoryMailer);
    throttlerStorage = app.get<ThrottlerStorageService>(getStorageToken());
    await runMigrations(db);
  });

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE TABLE audit_logs, credentials, password_reset_tokens, mfa_recovery_codes, refresh_tokens, users CASCADE`,
    );
    mailer.clear();
    throttlerStorage.onApplicationShutdown();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  async function initCsrf(agent: ReturnType<typeof request.agent>): Promise<string> {
    const res = await agent.get('/api/v1/auth/csrf').expect(200);
    const token = res.body.csrfToken as string;
    expect(token.length).toBeGreaterThanOrEqual(32);
    return token;
  }

  async function registerUser(
    agent: ReturnType<typeof request.agent>,
    email: string,
    password = 'VaultStrong!Password1',
  ) {
    const csrf = await initCsrf(agent);
    const res = await agent
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', csrf)
      .send({ email, password })
      .expect(201);

    const parsedUser = UserDtoSchema.parse(res.body.user);
    const rotatedCsrf = extractCookieValue(res.headers['set-cookie'], 'vault_csrf') ?? csrf;
    return { user: parsedUser, csrf: rotatedCsrf, res };
  }

  it('GET /api/v1/health reports database up', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'up' });
  });

  it('AC-1 & AC-2: registers user with Argon2id hash, sets HTTP-only cookies, rejects duplicate email, and logs in', async () => {
    const agent = request.agent(app.getHttpServer());
    const { user, csrf, res: regRes } = await registerUser(agent, 'Alice@Example.com');

    expect(user.email).toBe('alice@example.com');
    expect(user.mfaEnabled).toBe(false);
    expect(regRes.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(regRes.body)).not.toContain('passwordHash');

    const setCookies = regRes.headers['set-cookie'] as unknown as string[];
    expect(setCookies.some((c) => c.startsWith('vault_access=') && c.includes('HttpOnly'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('vault_refresh=') && c.includes('HttpOnly'))).toBe(true);

    const [dbUser] = await db.select().from(users).where(eq(users.id, user.id));
    expect(dbUser?.passwordHash).toMatch(/^\$argon2id\$m=65536,t=3,p=1\$/);

    // Duplicate registration -> 409 CONFLICT
    const dupRes = await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'alice@example.com', password: 'VaultStrong!Password1' })
      .expect(409);
    expect(ApiErrorEnvelopeSchema.parse(dupRes.body).error.code).toBe('CONFLICT');

    // Wrong password -> 401 UNAUTHORIZED + AUTH_LOGIN_FAILURE audit
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'alice@example.com', password: 'WrongPassword!123' })
      .expect(401);

    // Valid login -> 200 + /auth/me works
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'alice@example.com', password: 'VaultStrong!Password1' })
      .expect(200);
    expect(loginRes.body.mfaRequired).toBe(false);
    expect(loginRes.body.user.email).toBe('alice@example.com');

    const meRes = await agent.get('/api/v1/auth/me').expect(200);
    expect(meRes.body.user.id).toBe(user.id);

    const audits = await db.select().from(auditLogs).where(eq(auditLogs.userId, user.id));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['AUTH_REGISTER', 'AUTH_LOGIN_FAILURE', 'AUTH_LOGIN_SUCCESS']),
    );
  });

  it('AC-4: rotates refresh tokens and revokes entire family + audits on replay', async () => {
    const server = app.getHttpServer();
    const agent = request.agent(server);
    const { user, csrf, res: regRes } = await registerUser(agent, 'refresh@example.com');

    const r1 = extractCookieValue(regRes.headers['set-cookie'], 'vault_refresh');
    expect(r1).toBeDefined();

    // First refresh rotates R1 -> R2
    const refresh1 = await agent
      .post('/api/v1/auth/refresh')
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(200);
    expect(refresh1.body).toEqual({ ok: true });
    const r2 = extractCookieValue(refresh1.headers['set-cookie'], 'vault_refresh');
    expect(r2).toBeDefined();
    expect(r2).not.toBe(r1);

    // Replay R1 using separate stateless request -> 401 + entire family revoked!
    const replayRes = await request(server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`vault_refresh=${r1}`, `vault_csrf=${csrf}`])
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(401);
    expect(ApiErrorEnvelopeSchema.parse(replayRes.body).error.code).toBe('UNAUTHORIZED');

    // Now even R2 must be rejected because the whole family was revoked
    await request(server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`vault_refresh=${r2}`, `vault_csrf=${csrf}`])
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(401);

    const familyTokens = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, user.id));
    expect(familyTokens.every((t) => t.revokedAt !== null)).toBe(true);

    const reuseAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'AUTH_TOKEN_REUSE_DETECTED'));
    expect(reuseAudits.length).toBeGreaterThanOrEqual(1);
    expect(reuseAudits.every((a) => a.userId === user.id)).toBe(true);
  });

  it('AC-5: enforces CSRF token and Origin/Referer checks on state-changing routes', async () => {
    const agent = request.agent(app.getHttpServer());
    const { csrf } = await registerUser(agent, 'csrf@example.com');

    // Missing X-CSRF-Token header -> 403
    const missingHeader = await agent
      .post('/api/v1/credentials')
      .send({
        type: 'API_KEY',
        name: 'No CSRF',
        payload: { apiKey: 'sk_test_123456789' },
      })
      .expect(403);
    expect(ApiErrorEnvelopeSchema.parse(missingHeader.body).error.code).toBe('FORBIDDEN');

    // Untrusted Origin -> 403
    await agent
      .post('/api/v1/credentials')
      .set('Origin', 'https://malicious.site')
      .set('X-CSRF-Token', csrf)
      .send({
        type: 'API_KEY',
        name: 'Evil Origin',
        payload: { apiKey: 'sk_test_123456789' },
      })
      .expect(403);

    // Valid CSRF + Origin -> 201
    await agent
      .post('/api/v1/credentials')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', csrf)
      .send({
        type: 'API_KEY',
        name: 'Valid CSRF',
        payload: { apiKey: 'sk_test_123456789' },
      })
      .expect(201);
  });

  it('AC-3: enforces MFA enrollment, TOTP login challenge, single-use recovery code, and disable', async () => {
    const agent = request.agent(app.getHttpServer());
    const { user, csrf } = await registerUser(agent, 'mfa@example.com');

    // Enroll MFA
    const enrollRes = await agent
      .post('/api/v1/auth/mfa/enroll')
      .set('X-CSRF-Token', csrf)
      .send({ currentPassword: 'VaultStrong!Password1' })
      .expect(200);

    const secretBase32 = enrollRes.body.manualEntryKey as string;
    expect(enrollRes.body.otpauthUri).toContain('otpauth://totp/');

    const totp = new OTPAuth.TOTP({
      issuer: 'Vault',
      label: user.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });

    // Activate MFA
    const activateRes = await agent
      .post('/api/v1/auth/mfa/activate')
      .set('X-CSRF-Token', csrf)
      .send({ totpCode: totp.generate() })
      .expect(200);

    const recoveryCodes = activateRes.body.recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(8);

    // Logout
    await agent.post('/api/v1/auth/logout').set('X-CSRF-Token', csrf).send({}).expect(200);

    // Login now requires MFA and does NOT issue vault_access
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'mfa@example.com', password: 'VaultStrong!Password1' })
      .expect(200);
    expect(loginRes.body).toEqual({ mfaRequired: true });
    await agent.get('/api/v1/auth/me').expect(401);

    // Verify with invalid code -> 401
    await agent
      .post('/api/v1/auth/mfa/login-verify')
      .set('X-CSRF-Token', csrf)
      .send({ code: '000000' })
      .expect(401);

    // Verify with first recovery code -> 200
    const usedRecovery = recoveryCodes[0]!;
    const verifyRes = await agent
      .post('/api/v1/auth/mfa/login-verify')
      .set('X-CSRF-Token', csrf)
      .send({ code: usedRecovery })
      .expect(200);
    expect(verifyRes.body.user.mfaEnabled).toBe(true);
    const nextCsrf = extractCookieValue(verifyRes.headers['set-cookie'], 'vault_csrf') ?? csrf;

    await agent.get('/api/v1/auth/me').expect(200);

    // Try disabling MFA with the ALREADY-USED recovery code -> 401
    await agent
      .post('/api/v1/auth/mfa/disable')
      .set('X-CSRF-Token', nextCsrf)
      .send({ currentPassword: 'VaultStrong!Password1', code: usedRecovery })
      .expect(401);

    // Disable MFA with valid TOTP code -> 200
    const disableRes = await agent
      .post('/api/v1/auth/mfa/disable')
      .set('X-CSRF-Token', nextCsrf)
      .send({ currentPassword: 'VaultStrong!Password1', code: totp.generate() })
      .expect(200);
    expect(disableRes.body).toEqual({ mfaEnabled: false });
  });

  it('AC-6, AC-7, AC-8, AC-9, AC-10, AC-11: typed credentials CRUD, strict validation, anti-IDOR, filtering, update rotation, and audited reveal/copy', async () => {
    const agentA = request.agent(app.getHttpServer());
    const agentB = request.agent(app.getHttpServer());

    const { user: userA, csrf: csrfA } = await registerUser(agentA, 'usera@example.com');
    const { csrf: csrfB } = await registerUser(agentB, 'userb@example.com');

    // AC-7: invalid OAUTH2_CLIENT payload & unknown fields -> 400 VALIDATION_ERROR
    const invalidRes = await agentA
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrfA)
      .send({
        type: 'OAUTH2_CLIENT',
        name: 'Broken OAuth',
        extraField: 'mass-assignment',
        payload: {
          clientId: 'cid',
          tokenUrl: 'ftp://not-http.example.com',
        },
      })
      .expect(400);
    expect(ApiErrorEnvelopeSchema.parse(invalidRes.body).error.code).toBe('VALIDATION_ERROR');

    // AC-6: Create all 4 credential types for User A
    const stripeRes = await agentA
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrfA)
      .send({
        type: 'API_KEY',
        name: 'Stripe Production',
        description: 'Billing API key',
        tags: ['prod', 'payments'],
        payload: { apiKey: 'sk_live_supersecret9f2a', prefix: 'sk_live' },
      })
      .expect(201);
    const stripeCred = CredentialMetadataSchema.parse(stripeRes.body.credential);
    expect(stripeCred.maskedPreview).toBe('••••••••9f2a');
    expect(JSON.stringify(stripeRes.body)).not.toContain('sk_live_supersecret9f2a');

    // Verify DB stores ciphertext & never plaintext
    const [dbStripe] = await db
      .select()
      .from(credentials)
      .where(eq(credentials.id, stripeCred.id));
    expect(dbStripe?.ciphertext).not.toContain('sk_live_supersecret9f2a');
    expect(dbStripe?.keyVersion).toBe(1);

    await agentA
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrfA)
      .send({
        type: 'LOGIN',
        name: 'AWS Root Console',
        tags: ['prod', 'cloud'],
        payload: {
          username: 'ops@example.com',
          password: 'AwsRootPassword!99',
          url: 'https://console.aws.amazon.com',
        },
      })
      .expect(201);

    await agentA
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrfA)
      .send({
        type: 'KV_BUNDLE',
        name: 'Backend Dotenv',
        tags: ['staging'],
        payload: {
          entries: [
            { key: 'DATABASE_URL', value: 'postgres://secret' },
            { key: 'REDIS_URL', value: 'redis://secret' },
          ],
        },
      })
      .expect(201);

    // User B creates 1 credential
    await agentB
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrfB)
      .send({
        type: 'API_KEY',
        name: 'User B Secret Key',
        payload: { apiKey: 'userb_secret_key_12345' },
      })
      .expect(201);

    // AC-8: User A lists only own 3 credentials, filtered & searched without secrets
    const listAllA = await agentA.get('/api/v1/credentials?page=1&limit=20').expect(200);
    expect(listAllA.body.items).toHaveLength(3);
    expect(listAllA.body.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 3,
      totalPages: 1,
    });
    expect(JSON.stringify(listAllA.body)).not.toContain('sk_live_supersecret9f2a');
    expect(JSON.stringify(listAllA.body)).not.toContain('AwsRootPassword!99');
    expect(JSON.stringify(listAllA.body)).not.toContain('User B Secret Key');

    const filteredByTypeAndTag = await agentA
      .get('/api/v1/credentials?type=API_KEY&tag=payments&q=billing')
      .expect(200);
    expect(filteredByTypeAndTag.body.items).toHaveLength(1);
    expect(filteredByTypeAndTag.body.items[0].id).toBe(stripeCred.id);

    // AC-9: Anti-IDOR — User B cannot read, reveal, patch, or delete User A's credential
    await agentB.get(`/api/v1/credentials/${stripeCred.id}`).expect(404);
    await agentB
      .post(`/api/v1/credentials/${stripeCred.id}/reveal`)
      .set('X-CSRF-Token', csrfB)
      .send({ intent: 'reveal' })
      .expect(404);
    await agentB
      .patch(`/api/v1/credentials/${stripeCred.id}`)
      .set('X-CSRF-Token', csrfB)
      .send({ name: 'Hijacked' })
      .expect(404);
    await agentB
      .delete(`/api/v1/credentials/${stripeCred.id}`)
      .set('X-CSRF-Token', csrfB)
      .expect(404);

    // AC-10 & AC-11: Reveal and Copy set no-store and write CREDENTIAL_REVEALED / CREDENTIAL_COPIED audits
    const revealRes = await agentA
      .post(`/api/v1/credentials/${stripeCred.id}/reveal`)
      .set('X-CSRF-Token', csrfA)
      .send({ intent: 'reveal' })
      .expect(200);
    expect(revealRes.headers['cache-control']).toBe('no-store');
    expect(revealRes.body).toEqual({
      id: stripeCred.id,
      type: 'API_KEY',
      payload: { apiKey: 'sk_live_supersecret9f2a', prefix: 'sk_live' },
    });

    await agentA
      .post(`/api/v1/credentials/${stripeCred.id}/reveal`)
      .set('X-CSRF-Token', csrfA)
      .send({ intent: 'copy' })
      .expect(200);

    // PATCH validates payload against stored type and rotates DEK/IV
    await agentA
      .patch(`/api/v1/credentials/${stripeCred.id}`)
      .set('X-CSRF-Token', csrfA)
      .send({ payload: { username: 'wrong-type-shape' } })
      .expect(400);

    const patchRes = await agentA
      .patch(`/api/v1/credentials/${stripeCred.id}`)
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'Stripe Live Rotated',
        payload: { apiKey: 'sk_live_rotated_key_8888', prefix: 'sk_live' },
      })
      .expect(200);
    expect(patchRes.body.credential.name).toBe('Stripe Live Rotated');
    expect(patchRes.body.credential.maskedPreview).toBe('••••••••8888');

    const revealAfterPatch = await agentA
      .post(`/api/v1/credentials/${stripeCred.id}/reveal`)
      .set('X-CSRF-Token', csrfA)
      .send({})
      .expect(200);
    expect(revealAfterPatch.body.payload.apiKey).toBe('sk_live_rotated_key_8888');

    // DELETE owned credential
    const delRes = await agentA
      .delete(`/api/v1/credentials/${stripeCred.id}`)
      .set('X-CSRF-Token', csrfA)
      .expect(200);
    expect(delRes.body).toEqual({ deleted: true, id: stripeCred.id });
    await agentA.get(`/api/v1/credentials/${stripeCred.id}`).expect(404);

    // Verify audit logs contain actions without plaintext secret
    const userAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, userA.id))
      .orderBy(desc(auditLogs.createdAt));

    const actions = userAudits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'CREDENTIAL_CREATED',
        'CREDENTIAL_REVEALED',
        'CREDENTIAL_COPIED',
        'CREDENTIAL_UPDATED',
        'CREDENTIAL_DELETED',
      ]),
    );
    expect(JSON.stringify(userAudits)).not.toContain('sk_live_supersecret9f2a');
    expect(JSON.stringify(userAudits)).not.toContain('sk_live_rotated_key_8888');
  });

  it('AC-12: password reset revokes prior sessions while preserving decryptable encrypted credentials', async () => {
    const agent = request.agent(app.getHttpServer());
    const { user, csrf, res: regRes } = await registerUser(agent, 'reset@example.com');
    const oldRefresh = extractCookieValue(regRes.headers['set-cookie'], 'vault_refresh');

    const credRes = await agent
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrf)
      .send({
        type: 'LOGIN',
        name: 'Bank Login',
        payload: { username: 'me', password: 'BankSecret!999', url: 'https://bank.example.com' },
      })
      .expect(201);
    const credId = credRes.body.credential.id as string;

    // Request password reset -> 202 and never leaks token in HTTP body
    const reqResetRes = await agent
      .post('/api/v1/auth/password-reset/request')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'reset@example.com' })
      .expect(202);
    expect(JSON.stringify(reqResetRes.body)).not.toContain('resetToken');

    const dispatched = mailer.getLatestForEmail('reset@example.com');
    expect(dispatched).toBeDefined();

    // Confirm password reset -> 200
    await agent
      .post('/api/v1/auth/password-reset/confirm')
      .set('X-CSRF-Token', csrf)
      .send({
        token: dispatched!.resetToken,
        newPassword: 'NewVaultStrong!Password2',
      })
      .expect(200);

    // Token cannot be reused
    await agent
      .post('/api/v1/auth/password-reset/confirm')
      .set('X-CSRF-Token', csrf)
      .send({
        token: dispatched!.resetToken,
        newPassword: 'AnotherStrong!Password3',
      })
      .expect(400);

    // Prior refresh token is revoked
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`vault_refresh=${oldRefresh}`, `vault_csrf=${csrf}`])
      .set('X-CSRF-Token', csrf)
      .send({})
      .expect(401);

    // Login with new password succeeds and credential is still decryptable!
    const newAgent = request.agent(app.getHttpServer());
    const newCsrf = await initCsrf(newAgent);
    const newLoginRes = await newAgent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', newCsrf)
      .send({ email: 'reset@example.com', password: 'NewVaultStrong!Password2' })
      .expect(200);
    const postLoginCsrf =
      extractCookieValue(newLoginRes.headers['set-cookie'], 'vault_csrf') ?? newCsrf;

    const revealRes = await newAgent
      .post(`/api/v1/credentials/${credId}/reveal`)
      .set('X-CSRF-Token', postLoginCsrf)
      .send({ intent: 'reveal' })
      .expect(200);
    expect(revealRes.body.payload.password).toBe('BankSecret!999');
    expect(user.id).toBeDefined();
  });

  it('enforces endpoint rate limits on /auth/register returning 429 RATE_LIMITED', async () => {
    const agent = request.agent(app.getHttpServer());
    let csrf = await initCsrf(agent);

    for (let i = 0; i < 5; i++) {
      const regRes = await agent
        .post('/api/v1/auth/register')
        .set('X-CSRF-Token', csrf)
        .send({ email: `rl-${i}@example.com`, password: 'VaultStrong!Password1' })
        .expect(201);
      csrf = extractCookieValue(regRes.headers['set-cookie'], 'vault_csrf') ?? csrf;
    }

    const throttled = await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'rl-6@example.com', password: 'VaultStrong!Password1' })
      .expect(429);
    expect(ApiErrorEnvelopeSchema.parse(throttled.body).error.code).toBe('RATE_LIMITED');
  });

  it('supports KEK key rotation end-to-end: v1-encrypted credential remains readable when app boots with active version 2', async () => {
    const agentV1 = request.agent(app.getHttpServer());
    const { user, csrf } = await registerUser(agentV1, 'rotate@example.com');

    const createdRes = await agentV1
      .post('/api/v1/credentials')
      .set('X-CSRF-Token', csrf)
      .send({
        type: 'API_KEY',
        name: 'V1 Secret',
        payload: { apiKey: 'sk_v1_secret_value_1234' },
      })
      .expect(201);
    const credId = createdRes.body.credential.id as string;

    // Spin up a second app instance configured with VAULT_KEK_ACTIVE_VERSION=2
    const moduleV2 = await Test.createTestingModule({
      imports: [AppModule.register(buildTestEnv({ VAULT_KEK_ACTIVE_VERSION: '2' }))],
    }).compile();
    const appV2 = moduleV2.createNestApplication();
    configureHttpApp(appV2);
    await appV2.init();

    try {
      const agentV2 = request.agent(appV2.getHttpServer());
      const initCsrfV2 = await initCsrf(agentV2);
      const loginV2Res = await agentV2
        .post('/api/v1/auth/login')
        .set('X-CSRF-Token', initCsrfV2)
        .send({ email: 'rotate@example.com', password: 'VaultStrong!Password1' })
        .expect(200);
      const csrfV2 =
        extractCookieValue(loginV2Res.headers['set-cookie'], 'vault_csrf') ?? initCsrfV2;

      const revealV1UnderV2 = await agentV2
        .post(`/api/v1/credentials/${credId}/reveal`)
        .set('X-CSRF-Token', csrfV2)
        .send({ intent: 'reveal' })
        .expect(200);
      expect(revealV1UnderV2.body.payload.apiKey).toBe('sk_v1_secret_value_1234');

      // New write uses keyVersion 2
      const v2CredRes = await agentV2
        .post('/api/v1/credentials')
        .set('X-CSRF-Token', csrfV2)
        .send({
          type: 'API_KEY',
          name: 'V2 Secret',
          payload: { apiKey: 'sk_v2_secret_value_5678' },
        })
        .expect(201);

      const [dbV2] = await db
        .select()
        .from(credentials)
        .where(eq(credentials.id, v2CredRes.body.credential.id as string));
      expect(dbV2?.keyVersion).toBe(2);
      expect(user.id).toBeDefined();
    } finally {
      await appV2.close();
    }
  });

  it('paginates credentials deterministically with limit=10 across pages even on identical timestamps', async () => {
    const agent = request.agent(app.getHttpServer());
    let csrf = await initCsrf(agent);

    const regRes = await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'paginate@example.com', password: 'VaultStrong!Password1' })
      .expect(201);
    csrf = extractCookieValue(regRes.headers['set-cookie'], 'vault_csrf') ?? csrf;
    const userId = regRes.body.user.id as string;

    // Insert 15 credentials sharing the exact same updatedAt timestamp
    const sharedTimestamp = new Date('2026-06-01T12:00:00.000Z');
    const insertedIds: string[] = [];
    for (let i = 1; i <= 15; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      insertedIds.push(id);
      await db.insert(credentials).values({
        id,
        userId,
        type: 'API_KEY',
        name: `Key ${String(i).padStart(2, '0')}`,
        tags: ['pag'],
        maskedPreview: '••••1234',
        ciphertext: 'ct',
        iv: 'iv',
        authTag: 'tag',
        wrappedDek: 'wdek',
        dekIv: 'div',
        dekAuthTag: 'dtag',
        keyVersion: 1,
        createdAt: sharedTimestamp,
        updatedAt: sharedTimestamp,
      });
    }

    const page1 = await agent.get('/api/v1/credentials?page=1&limit=10').expect(200);
    const page2 = await agent.get('/api/v1/credentials?page=2&limit=10').expect(200);

    expect(page1.body.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 15,
      totalPages: 2,
    });
    expect(page2.body.pagination).toEqual({
      page: 2,
      limit: 10,
      total: 15,
      totalPages: 2,
    });
    expect(page1.body.items).toHaveLength(10);
    expect(page2.body.items).toHaveLength(5);

    const p1Ids = page1.body.items.map((item: { id: string }) => item.id);
    const p2Ids = page2.body.items.map((item: { id: string }) => item.id);
    // Deterministic DESC id tie-breaker: no duplicates or missing rows across pages
    expect(new Set([...p1Ids, ...p2Ids]).size).toBe(15);
    expect(p1Ids[0]).toBe(insertedIds[14]);
    expect(p2Ids[4]).toBe(insertedIds[0]);

    // Out-of-range page beyond totalPages returns empty items with accurate totals
    const outOfRange = await agent.get('/api/v1/credentials?page=99&limit=10').expect(200);
    expect(outOfRange.body.items).toHaveLength(0);
    expect(outOfRange.body.pagination).toEqual({
      page: 99,
      limit: 10,
      total: 15,
      totalPages: 2,
    });

    // Invalid pagination query parameters fail validation cleanly (400)
    await agent.get('/api/v1/credentials?page=0').expect(400);
    await agent.get('/api/v1/credentials?limit=51').expect(400);
    await agent.get('/api/v1/credentials?page=100001').expect(400);
  });
});
