import { z } from 'zod';

const BooleanFlagSchema = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((value) => value === true || value === 'true');

const OriginUrlSchema = z
  .string()
  .trim()
  .url('Each CORS_ORIGIN entry must be a valid URL')
  .refine(
    (val) => val.startsWith('http://') || val.startsWith('https://'),
    'CORS_ORIGIN must use http:// or https://',
  )
  .transform((val) => new URL(val).origin);

export const RawEnvSchema = z.object({
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  COOKIE_SECURE: BooleanFlagSchema.default(false),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
  VAULT_KEK_ACTIVE_VERSION: z.coerce.number().int().positive(),
  VAULT_KEK_KEYS_JSON: z.string().trim().min(2, 'VAULT_KEK_KEYS_JSON is required'),
  UI_REVEAL_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(30),
});

export interface ParsedEnv {
  databaseUrl: string;
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  corsOrigins: string[];
  cookieSecure: boolean;
  jwtAccessSecret: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  kekActiveVersion: number;
  kekKeys: Map<number, Buffer>;
  uiRevealTimeoutSeconds: number;
}

function parseCorsOrigins(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) {
    throw new Error('CORS_ORIGIN must specify at least one valid origin');
  }
  return parts.map((origin) => OriginUrlSchema.parse(origin));
}

function parseKekKeys(rawJson: string, activeVersion: number): Map<number, Buffer> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch (error) {
    throw new Error(
      `VAULT_KEK_KEYS_JSON must be valid JSON: ${(error as Error).message}`,
    );
  }

  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw new Error('VAULT_KEK_KEYS_JSON must be a JSON object mapping versions to base64 keys');
  }

  const keyEntries = Object.entries(decoded as Record<string, unknown>);
  if (keyEntries.length === 0) {
    throw new Error('VAULT_KEK_KEYS_JSON must contain at least one key');
  }

  const kekMap = new Map<number, Buffer>();
  for (const [versionKey, rawBase64] of keyEntries) {
    if (!/^[1-9]\d*$/.test(versionKey)) {
      throw new Error(
        `Invalid KEK version "${versionKey}" in VAULT_KEK_KEYS_JSON: must be a positive integer string`,
      );
    }
    if (typeof rawBase64 !== 'string' || rawBase64.trim().length === 0) {
      throw new Error(`KEK version "${versionKey}" must map to a non-empty base64 string`);
    }

    const keyBuffer = Buffer.from(rawBase64, 'base64');
    if (keyBuffer.length !== 32) {
      throw new Error(
        `KEK version "${versionKey}" must decode to exactly 32 bytes (got ${keyBuffer.length} bytes)`,
      );
    }

    kekMap.set(Number(versionKey), keyBuffer);
  }

  if (!kekMap.has(activeVersion)) {
    throw new Error(
      `VAULT_KEK_ACTIVE_VERSION (${activeVersion}) was not found in VAULT_KEK_KEYS_JSON`,
    );
  }

  return kekMap;
}

export function parseEnv(rawEnv: Record<string, string | undefined>): ParsedEnv {
  const parsed = RawEnvSchema.parse(rawEnv);
  const corsOrigins = parseCorsOrigins(parsed.CORS_ORIGIN);
  const kekKeys = parseKekKeys(parsed.VAULT_KEK_KEYS_JSON, parsed.VAULT_KEK_ACTIVE_VERSION);

  return {
    databaseUrl: parsed.DATABASE_URL,
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    corsOrigins,
    cookieSecure: parsed.NODE_ENV === 'production' ? true : parsed.COOKIE_SECURE,
    jwtAccessSecret: parsed.JWT_ACCESS_SECRET,
    jwtAccessTtlSeconds: parsed.JWT_ACCESS_TTL_SECONDS,
    jwtRefreshTtlSeconds: parsed.JWT_REFRESH_TTL_SECONDS,
    kekActiveVersion: parsed.VAULT_KEK_ACTIVE_VERSION,
    kekKeys,
    uiRevealTimeoutSeconds: parsed.UI_REVEAL_TIMEOUT_SECONDS,
  };
}
