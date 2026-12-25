import { describe, expect, it } from 'vitest';
import {
  CreateCredentialSchema,
  ListCredentialsQuerySchema,
  RegisterRequestSchema,
  RevealCredentialRequestSchema,
  buildMaskedPreview,
} from '../src/index.js';

describe('Auth schemas', () => {
  it('accepts strong password and normalizes email', () => {
    const parsed = RegisterRequestSchema.parse({
      email: '  Alice@Example.COM ',
      password: 'Str0ng!Password#2026',
    });
    expect(parsed.email).toBe('alice@example.com');
  });

  it('rejects weak passwords and unknown fields (anti-mass-assignment)', () => {
    expect(() =>
      RegisterRequestSchema.parse({
        email: 'alice@example.com',
        password: 'weak',
      }),
    ).toThrow();

    expect(() =>
      RegisterRequestSchema.parse({
        email: 'alice@example.com',
        password: 'Str0ng!Password#2026',
        role: 'ADMIN',
      }),
    ).toThrow();
  });
});

describe('Credential schemas', () => {
  it('validates discriminated union payloads and rejects unknown fields', () => {
    const valid = CreateCredentialSchema.parse({
      type: 'OAUTH2_CLIENT',
      name: 'GitHub OAuth',
      tags: ['dev'],
      payload: {
        clientId: 'client_1234567890abcdef',
        clientSecret: 'super-secret-value',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        scopes: ['read:user'],
      },
    });
    expect(valid.type).toBe('OAUTH2_CLIENT');

    expect(() =>
      CreateCredentialSchema.parse({
        type: 'OAUTH2_CLIENT',
        name: 'Broken OAuth',
        payload: {
          clientId: 'id',
          tokenUrl: 'https://example.com/token',
        },
      }),
    ).toThrow();

    expect(() =>
      CreateCredentialSchema.parse({
        type: 'API_KEY',
        name: 'Key',
        userId: '00000000-0000-0000-0000-000000000000',
        payload: { apiKey: 'secret' },
      }),
    ).toThrow();
  });

  it('rejects duplicate keys in KV_BUNDLE and non-http URLs', () => {
    expect(() =>
      CreateCredentialSchema.parse({
        type: 'KV_BUNDLE',
        name: 'Env',
        payload: {
          entries: [
            { key: 'PORT', value: '3000' },
            { key: 'PORT', value: '4000' },
          ],
        },
      }),
    ).toThrow();

    expect(() =>
      CreateCredentialSchema.parse({
        type: 'LOGIN',
        name: 'Bad URL',
        payload: {
          username: 'user',
          password: 'pw',
          url: 'javascript:alert(1)',
        },
      }),
    ).toThrow();
  });

  it('caps list pagination limit at 50 and page at 100000, and defaults reveal intent', () => {
    expect(ListCredentialsQuerySchema.parse({}).limit).toBe(20);
    expect(() => ListCredentialsQuerySchema.parse({ limit: 51 })).toThrow();
    expect(() => ListCredentialsQuerySchema.parse({ page: 0 })).toThrow();
    expect(() => ListCredentialsQuerySchema.parse({ page: 100_001 })).toThrow();
    expect(RevealCredentialRequestSchema.parse({}).intent).toBe('reveal');
  });

  it('never leaks short API keys in maskedPreview', () => {
    expect(
      buildMaskedPreview({ type: 'API_KEY', payload: { apiKey: 'short' } }),
    ).toBe('••••••••');
    expect(
      buildMaskedPreview({ type: 'API_KEY', payload: { apiKey: 'sk_live_1234567890abcd' } }),
    ).toBe('••••••••abcd');
    expect(
      buildMaskedPreview({
        type: 'KV_BUNDLE',
        payload: { entries: [{ key: 'A', value: '1' }, { key: 'B', value: '2' }] },
      }),
    ).toBe('2 keys');
  });
});
