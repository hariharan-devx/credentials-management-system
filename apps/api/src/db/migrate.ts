import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { VaultDatabase } from './client';

export async function runMigrations(
  db: VaultDatabase,
  migrationsFolder = path.resolve(__dirname, '../../drizzle'),
): Promise<void> {
  await migrate(db, { migrationsFolder });
}
