import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://vault:vault_dev_password@127.0.0.1:5432/vault_db',
  },
  strict: true,
  verbose: true,
});
