import { z } from 'zod';

export const CredentialTypeSchema = z.enum([
  'API_KEY',
  'LOGIN',
  'OAUTH2_CLIENT',
  'KV_BUNDLE',
]);

export type CredentialType = z.infer<typeof CredentialTypeSchema>;

const HttpUrlSchema = z
  .string()
  .trim()
  .url('Must be a valid URL')
  .max(2048)
  .refine(
    (value) => value.startsWith('https://') || value.startsWith('http://'),
    'URL must use http:// or https://',
  );

export const ApiKeyPayloadSchema = z
  .object({
    apiKey: z.string().min(1, 'API key is required').max(8192),
    prefix: z.string().trim().max(64).optional(),
  })
  .strict();

export const LoginPayloadSchema = z
  .object({
    username: z.string().trim().min(1, 'Username is required').max(320),
    password: z.string().min(1, 'Password is required').max(4096),
    url: HttpUrlSchema.optional(),
  })
  .strict();

export const OAuth2ClientPayloadSchema = z
  .object({
    clientId: z.string().trim().min(1, 'Client ID is required').max(512),
    clientSecret: z.string().min(1, 'Client secret is required').max(4096),
    tokenUrl: HttpUrlSchema,
    scopes: z.array(z.string().trim().min(1).max(128)).max(50).default([]),
  })
  .strict();

export const KvEntrySchema = z
  .object({
    key: z.string().trim().min(1, 'Key is required').max(128),
    value: z.string().max(8192),
  })
  .strict();

export const KvBundlePayloadSchema = z
  .object({
    entries: z
      .array(KvEntrySchema)
      .min(1, 'At least one key-value pair is required')
      .max(100, 'At most 100 entries allowed')
      .refine(
        (entries) => new Set(entries.map((e) => e.key)).size === entries.length,
        'Duplicate keys are not allowed in a KV bundle',
      ),
  })
  .strict();

export const CredentialPayloadByTypeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('API_KEY'), payload: ApiKeyPayloadSchema }).strict(),
  z.object({ type: z.literal('LOGIN'), payload: LoginPayloadSchema }).strict(),
  z.object({ type: z.literal('OAUTH2_CLIENT'), payload: OAuth2ClientPayloadSchema }).strict(),
  z.object({ type: z.literal('KV_BUNDLE'), payload: KvBundlePayloadSchema }).strict(),
]);

const TagSchema = z.string().trim().min(1).max(32);

const MetadataFields = {
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().trim().max(500).optional(),
  tags: z.array(TagSchema).max(10).default([]),
};

export const CreateCredentialSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('API_KEY'),
      ...MetadataFields,
      payload: ApiKeyPayloadSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('LOGIN'),
      ...MetadataFields,
      payload: LoginPayloadSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('OAUTH2_CLIENT'),
      ...MetadataFields,
      payload: OAuth2ClientPayloadSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('KV_BUNDLE'),
      ...MetadataFields,
      payload: KvBundlePayloadSchema,
    })
    .strict(),
]);

export const UpdateCredentialMetadataSchema = z
  .object({
    name: MetadataFields.name.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    tags: z.array(TagSchema).max(10).optional(),
  })
  .strict();

export const MAX_CREDENTIALS_PAGE = 100_000;

export const ListCredentialsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(MAX_CREDENTIALS_PAGE).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    type: CredentialTypeSchema.optional(),
    q: z.string().trim().max(100).optional(),
    tag: TagSchema.optional(),
  })
  .strict();

export const RevealCredentialRequestSchema = z
  .object({
    intent: z.enum(['reveal', 'copy']).default('reveal'),
  })
  .strict();

export const CredentialMetadataSchema = z
  .object({
    id: z.string().uuid(),
    type: CredentialTypeSchema,
    name: z.string(),
    description: z.string().nullable(),
    tags: z.array(z.string()),
    maskedPreview: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type ApiKeyPayload = z.infer<typeof ApiKeyPayloadSchema>;
export type LoginPayload = z.infer<typeof LoginPayloadSchema>;
export type OAuth2ClientPayload = z.infer<typeof OAuth2ClientPayloadSchema>;
export type KvBundlePayload = z.infer<typeof KvBundlePayloadSchema>;
export type CredentialTypedPayload = z.infer<typeof CredentialPayloadByTypeSchema>;
export type CreateCredentialRequest = z.infer<typeof CreateCredentialSchema>;
export type UpdateCredentialMetadataRequest = z.infer<typeof UpdateCredentialMetadataSchema>;
export type ListCredentialsQuery = z.infer<typeof ListCredentialsQuerySchema>;
export type RevealCredentialRequest = z.infer<typeof RevealCredentialRequestSchema>;
export type CredentialMetadata = z.infer<typeof CredentialMetadataSchema>;

/**
 * Generates a non-sensitive masked preview string for list views.
 * Never exposes full secrets or short API keys.
 */
export function buildMaskedPreview(input: CredentialTypedPayload): string {
  switch (input.type) {
    case 'API_KEY': {
      const key = input.payload.apiKey;
      const suffix = key.length > 8 ? key.slice(-4) : '';
      return suffix ? `••••••••${suffix}` : '••••••••';
    }
    case 'LOGIN': {
      return input.payload.username.slice(0, 48);
    }
    case 'OAUTH2_CLIENT': {
      const id = input.payload.clientId;
      return id.length > 12 ? `${id.slice(0, 6)}••••${id.slice(-4)}` : '••••••••';
    }
    case 'KV_BUNDLE': {
      const count = input.payload.entries.length;
      return `${count} ${count === 1 ? 'key' : 'keys'}`;
    }
  }
}

export function getPayloadSchemaForType(type: CredentialType) {
  switch (type) {
    case 'API_KEY':
      return ApiKeyPayloadSchema;
    case 'LOGIN':
      return LoginPayloadSchema;
    case 'OAUTH2_CLIENT':
      return OAuth2ClientPayloadSchema;
    case 'KV_BUNDLE':
      return KvBundlePayloadSchema;
  }
}
