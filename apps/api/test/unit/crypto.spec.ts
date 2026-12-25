import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.schema';
import { EnvService } from '../../src/config/env.service';
import { CryptoService } from '../../src/modules/crypto/crypto.service';

function makeCryptoService(options?: {
  activeVersion?: number;
  keys?: Record<string, string>;
}): CryptoService {
  const keys = options?.keys ?? {
    '1': randomBytes(32).toString('base64'),
  };
  const parsed = parseEnv({
    DATABASE_URL: 'postgresql://vault:vault_dev_password@localhost:5432/vault_db',
    NODE_ENV: 'test',
    PORT: '3001',
    CORS_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: 'false',
    JWT_ACCESS_SECRET: 'a-very-long-random-jwt-secret-key-at-least-32-chars',
    JWT_ACCESS_TTL_SECONDS: '900',
    JWT_REFRESH_TTL_SECONDS: '604800',
    VAULT_KEK_ACTIVE_VERSION: String(options?.activeVersion ?? 1),
    VAULT_KEK_KEYS_JSON: JSON.stringify(keys),
  });
  return new CryptoService(new EnvService(parsed));
}

describe('CryptoService', () => {
  it('encrypts and decrypts credential payloads with AES-256-GCM envelope encryption and unique DEK/IV per write', () => {
    const crypto = makeCryptoService();
    const userId = randomUUID();
    const credentialId = randomUUID();
    const payload = { apiKey: 'sk_live_1234567890abcdef', prefix: 'sk_live' };

    const env1 = crypto.encryptCredentialPayload({
      userId,
      credentialId,
      type: 'API_KEY',
      payload,
    });
    const env2 = crypto.encryptCredentialPayload({
      userId,
      credentialId,
      type: 'API_KEY',
      payload,
    });

    expect(env1.keyVersion).toBe(1);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.dekIv).not.toBe(env2.dekIv);
    expect(env1.wrappedDek).not.toBe(env2.wrappedDek);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    const decrypted = crypto.decryptCredentialPayload<typeof payload>({
      userId,
      credentialId,
      type: 'API_KEY',
      envelope: env1,
    });
    expect(decrypted).toEqual(payload);
  });

  it('fails decryption if AAD context (userId, credentialId, or type) is tampered', () => {
    const crypto = makeCryptoService();
    const userId = randomUUID();
    const otherUserId = randomUUID();
    const credentialId = randomUUID();
    const otherCredId = randomUUID();

    const envelope = crypto.encryptCredentialPayload({
      userId,
      credentialId,
      type: 'LOGIN',
      payload: { username: 'alice', password: 'secret-password' },
    });

    expect(() =>
      crypto.decryptCredentialPayload({
        userId: otherUserId,
        credentialId,
        type: 'LOGIN',
        envelope,
      }),
    ).toThrow();

    expect(() =>
      crypto.decryptCredentialPayload({
        userId,
        credentialId: otherCredId,
        type: 'LOGIN',
        envelope,
      }),
    ).toThrow();

    expect(() =>
      crypto.decryptCredentialPayload({
        userId,
        credentialId,
        type: 'API_KEY',
        envelope,
      }),
    ).toThrow();
  });

  it('supports key rotation: decrypts v1 records after VAULT_KEK_ACTIVE_VERSION rotates to v2', () => {
    const k1 = randomBytes(32).toString('base64');
    const k2 = randomBytes(32).toString('base64');
    const cryptoV1 = makeCryptoService({ activeVersion: 1, keys: { '1': k1 } });

    const userId = randomUUID();
    const credentialId = randomUUID();
    const payload = { clientId: 'cid', clientSecret: 'csec', tokenUrl: 'https://auth.example.com/token', scopes: ['read'] };

    const v1Envelope = cryptoV1.encryptCredentialPayload({
      userId,
      credentialId,
      type: 'OAUTH2_CLIENT',
      payload,
    });
    expect(v1Envelope.keyVersion).toBe(1);

    const cryptoV2 = makeCryptoService({
      activeVersion: 2,
      keys: { '1': k1, '2': k2 },
    });

    const decryptedV1 = cryptoV2.decryptCredentialPayload({
      userId,
      credentialId,
      type: 'OAUTH2_CLIENT',
      envelope: v1Envelope,
    });
    expect(decryptedV1).toEqual(payload);

    const v2Envelope = cryptoV2.encryptCredentialPayload({
      userId,
      credentialId,
      type: 'OAUTH2_CLIENT',
      payload,
    });
    expect(v2Envelope.keyVersion).toBe(2);
    expect(
      cryptoV2.decryptCredentialPayload({
        userId,
        credentialId,
        type: 'OAUTH2_CLIENT',
        envelope: v2Envelope,
      }),
    ).toEqual(payload);
  });

  it('encrypts and decrypts MFA secrets bound to userId and keyVersion', () => {
    const crypto = makeCryptoService();
    const userId = randomUUID();
    const otherUserId = randomUUID();
    const secret = 'JBSWY3DPEHPK3PXP';

    const encrypted = crypto.encryptMfaSecret(userId, secret);
    expect(encrypted).not.toContain(secret);
    expect(crypto.decryptMfaSecret(userId, encrypted)).toBe(secret);
    expect(() => crypto.decryptMfaSecret(otherUserId, encrypted)).toThrow();
  });

  it('hashes and verifies passwords with Argon2id and runs dummy verification safely', async () => {
    const crypto = makeCryptoService();
    const hash1 = await crypto.hashPassword('StrongPass!1234');
    const hash2 = await crypto.hashPassword('StrongPass!1234');

    expect(hash1).toMatch(/^\$argon2id\$m=65536,t=3,p=1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(hash1).not.toBe(hash2);
    await expect(crypto.verifyPassword('StrongPass!1234', hash1)).resolves.toBe(true);
    await expect(crypto.verifyPassword('WrongPass!1234', hash1)).resolves.toBe(false);
    await expect(crypto.verifyDummyPassword('WrongPass!1234')).resolves.toBeUndefined();
  });

  it('hashes tokens deterministically with SHA-256 and compares strings in constant time', () => {
    const crypto = makeCryptoService();
    const token = crypto.generateRandomToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(crypto.hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(crypto.hashToken(token)).toBe(crypto.hashToken(token));

    expect(crypto.timingSafeEqualStrings('abc123', 'abc123')).toBe(true);
    expect(crypto.timingSafeEqualStrings('abc123', 'abc124')).toBe(false);
    expect(crypto.timingSafeEqualStrings('abc123', 'abc')).toBe(false);
  });

  it('generates recovery codes in XXXX-XXXX format', () => {
    const crypto = makeCryptoService();
    const codes = crypto.generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    }
    expect(new Set(codes).size).toBe(8);
  });
});
