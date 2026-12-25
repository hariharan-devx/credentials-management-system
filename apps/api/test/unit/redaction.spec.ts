import { describe, expect, it } from 'vitest';
import { redactSensitiveData, redactString } from '../../src/common/redaction';

describe('redaction utility', () => {
  it('redacts sensitive keys deeply across nested objects and arrays', () => {
    const input = {
      email: 'user@example.com',
      password: 'MySecretPassword!1',
      nested: {
        apiKey: 'sk_live_secret',
        clientSecret: 'oauth_secret',
        totpSecret: 'JBSWY3DPEHPK3PXP',
        wrappedDek: 'base64dek',
        kekKeys: { '1': 'rawkek' },
        safeField: 'hello',
      },
      items: [
        { token: 'tok_123', label: 'item1' },
        { cookie: 'vault_access=jwt', authorization: 'Bearer xyz' },
      ],
    };

    const redacted = redactSensitiveData(input) as Record<string, unknown>;
    expect(redacted.email).toBe('user@example.com');
    expect(redacted.password).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).apiKey).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).clientSecret).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).totpSecret).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).wrappedDek).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).kekKeys).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).safeField).toBe('hello');
    expect((redacted.items as Array<Record<string, unknown>>)[0]?.token).toBe('[REDACTED]');
    expect((redacted.items as Array<Record<string, unknown>>)[0]?.label).toBe('item1');
    expect((redacted.items as Array<Record<string, unknown>>)[1]?.cookie).toBe('[REDACTED]');
    expect((redacted.items as Array<Record<string, unknown>>)[1]?.authorization).toBe('[REDACTED]');
  });

  it('handles circular references without infinite recursion', () => {
    const obj: Record<string, unknown> = { name: 'test', secret: 'hidden' };
    obj.self = obj;

    const redacted = redactSensitiveData(obj) as Record<string, unknown>;
    expect(redacted.name).toBe('test');
    expect(redacted.secret).toBe('[REDACTED]');
    expect(redacted.self).toBe('[Circular]');
  });

  it('redacts bearer tokens and cookie secrets from strings', () => {
    const msg = 'Failed request with Bearer eyJhbGciOiJIUzI1NiJ9.abc.def and vault_access=secretjwt';
    const cleaned = redactString(msg);
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).not.toContain('secretjwt');
  });
});
