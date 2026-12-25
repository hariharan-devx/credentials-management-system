import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index';

export type VaultSchema = typeof schema;
export type VaultDatabase = NodePgDatabase<VaultSchema>;
export type VaultTransaction = Parameters<Parameters<VaultDatabase['transaction']>[0]>[0];
export type DbExecutor = VaultDatabase | VaultTransaction;

export function createPgPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function createDb(pool: Pool): VaultDatabase {
  return drizzle(pool, { schema });
}
