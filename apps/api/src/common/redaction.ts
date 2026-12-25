const SENSITIVE_KEY_TOKENS = [
  'password',
  'secret',
  'token',
  'dek',
  'kek',
  'cookie',
  'authorization',
  'totpsecret',
  'apikey',
  'clientsecret',
  'ciphertext',
  'authtag',
  'mfasecret',
];

const REDACTED = '[REDACTED]';

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_TOKENS.some((token) => normalized.includes(token));
}

export function redactString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(vault_access|vault_refresh|vault_mfa_challenge|vault_csrf)=[^;\s]+/gi,
      '$1=[REDACTED]',
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      '[REDACTED_JWT]',
    );
}

export function redactSensitiveData(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return redactString(value);
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Buffer) {
    return `[Buffer(${value.length})]`;
  }

  if (depth > 10) {
    return '[MaxDepth]';
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, seen, depth + 1));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      output[key] = REDACTED;
    } else {
      output[key] = redactSensitiveData(entry, seen, depth + 1);
    }
  }
  return output;
}
