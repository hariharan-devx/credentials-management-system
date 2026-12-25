import { pgEnum } from 'drizzle-orm/pg-core';

export const credentialTypeEnum = pgEnum('credential_type', [
  'API_KEY',
  'LOGIN',
  'OAUTH2_CLIENT',
  'KV_BUNDLE',
]);
