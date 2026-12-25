import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createPgPool, type VaultDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { auditLogs, credentials, refreshTokens, users } from '../../src/db/schema';
import type { Pool } from 'pg';

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://vault:vault_dev_password@127.0.0.1:55432/vault_db';

describe('Drizzle PostgreSQL schema & migrations', () => {
  let pool: Pool;
  let db: VaultDatabase;

  beforeAll(async () => {
    pool = createPgPool(TEST_DB_URL);
    db = createDb(pool);
    await runMigrations(db);
  });

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE TABLE audit_logs, credentials, password_reset_tokens, mfa_recovery_codes, refresh_tokens, users CASCADE`,
    );
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates all required tables and indexes', async () => {
    const indexesResult = await db.execute<{ indexname: string }>(sql`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `);
    const indexNames = indexesResult.rows.map((r) => r.indexname);

    expect(indexNames).toContain('idx_credentials_user_updated');
    expect(indexNames).toContain('idx_credentials_user_type');
    expect(indexNames).toContain('idx_credentials_tags_gin');
    expect(indexNames).toContain('idx_refresh_tokens_family');
    expect(indexNames).toContain('idx_audit_logs_user_created');
  });

  it('enforces unique email and cascades user deletion to credentials/tokens while preserving audit logs', async () => {
    const [user] = await db
      .insert(users)
      .values({
        email: 'owner@example.com',
        passwordHash: 'argon2id-hash',
      })
      .returning();

    expect(user).toBeDefined();
    if (!user) throw new Error('Expected inserted user');

    await expect(
      db.insert(users).values({
        email: 'owner@example.com',
        passwordHash: 'another-hash',
      }),
    ).rejects.toThrow();

    const credId = randomUUID();
    await db.insert(credentials).values({
      id: credId,
      userId: user.id,
      type: 'API_KEY',
      name: 'Stripe',
      tags: ['prod'],
      maskedPreview: '••••1234',
      ciphertext: 'ct',
      iv: 'iv',
      authTag: 'tag',
      wrappedDek: 'wdek',
      dekIv: 'div',
      dekAuthTag: 'dtag',
      keyVersion: 1,
    });

    await db.insert(refreshTokens).values({
      userId: user.id,
      familyId: randomUUID(),
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await db.insert(auditLogs).values({
      userId: user.id,
      action: 'CREDENTIAL_CREATED',
      targetType: 'CREDENTIAL',
      targetId: credId,
      outcome: 'SUCCESS',
      metadataJson: { type: 'API_KEY' },
    });

    await db.delete(users).where(eq(users.id, user.id));

    const remainingCreds = await db.select().from(credentials);
    const remainingTokens = await db.select().from(refreshTokens);
    const remainingAudits = await db.select().from(auditLogs);

    expect(remainingCreds).toHaveLength(0);
    expect(remainingTokens).toHaveLength(0);
    expect(remainingAudits).toHaveLength(1);
    expect(remainingAudits[0]?.userId).toBeNull();
  });
});
