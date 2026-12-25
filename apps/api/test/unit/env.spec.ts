import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.schema';

function makeValidEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const key1 = randomBytes(32).toString('base64');
  return {
    DATABASE_URL: 'postgresql://vault:vault_dev_password@localhost:5432/vault_db',
    NODE_ENV: 'test',
    PORT: '3001',
    CORS_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: 'false',
    JWT_ACCESS_SECRET: 'a-very-long-random-jwt-secret-key-at-least-32-chars',
    JWT_ACCESS_TTL_SECONDS: '900',
    JWT_REFRESH_TTL_SECONDS: '604800',
    VAULT_KEK_ACTIVE_VERSION: '1',
    VAULT_KEK_KEYS_JSON: JSON.stringify({ '1': key1 }),
    ...overrides,
  };
}

describe('parseEnv', () => {
  it('parses valid environment configuration and decodes 32-byte KEK keys', () => {
    const key1 = randomBytes(32);
    const key2 = randomBytes(32);
    const parsed = parseEnv(
      makeValidEnv({
        VAULT_KEK_ACTIVE_VERSION: '2',
        VAULT_KEK_KEYS_JSON: JSON.stringify({
          '1': key1.toString('base64'),
          '2': key2.toString('base64'),
        }),
        CORS_ORIGIN: 'http://localhost:5173,https://vault.example.com',
        COOKIE_SECURE: 'false',
      }),
    );

    expect(parsed.kekActiveVersion).toBe(2);
    expect(parsed.kekKeys.get(1)?.equals(key1)).toBe(true);
    expect(parsed.kekKeys.get(2)?.equals(key2)).toBe(true);
    expect(parsed.cookieSecure).toBe(false);
    expect(parsed.corsOrigins).toEqual(['http://localhost:5173', 'https://vault.example.com']);
  });

  it('parses COOKIE_SECURE="true" as boolean true and enforces cookieSecure=true in production', () => {
    const parsed = parseEnv(makeValidEnv({ COOKIE_SECURE: 'true' }));
    expect(parsed.cookieSecure).toBe(true);

    const prodParsed = parseEnv(
      makeValidEnv({ NODE_ENV: 'production', COOKIE_SECURE: 'false' }),
    );
    expect(prodParsed.cookieSecure).toBe(true);
  });

  it('rejects when VAULT_KEK_ACTIVE_VERSION is missing from VAULT_KEK_KEYS_JSON', () => {
    expect(() =>
      parseEnv(
        makeValidEnv({
          VAULT_KEK_ACTIVE_VERSION: '2',
        }),
      ),
    ).toThrow(/VAULT_KEK_ACTIVE_VERSION/);
  });

  it('rejects KEK keys that are not exactly 32 bytes', () => {
    expect(() =>
      parseEnv(
        makeValidEnv({
          VAULT_KEK_KEYS_JSON: JSON.stringify({
            '1': randomBytes(16).toString('base64'),
          }),
        }),
      ),
    ).toThrow(/32 bytes/);
  });

  it('rejects non-positive integer KEK version keys', () => {
    expect(() =>
      parseEnv(
        makeValidEnv({
          VAULT_KEK_KEYS_JSON: JSON.stringify({
            '0': randomBytes(32).toString('base64'),
          }),
        }),
      ),
    ).toThrow();
  });

  it('rejects invalid JWT_ACCESS_SECRET shorter than 32 chars', () => {
    expect(() =>
      parseEnv(
        makeValidEnv({
          JWT_ACCESS_SECRET: 'short',
        }),
      ),
    ).toThrow();
  });
});
