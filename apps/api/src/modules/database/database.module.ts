import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import type { Pool } from 'pg';
import { EnvService } from '../../config/env.service';
import { createDb, createPgPool, type VaultDatabase } from '../../db/client';

export const PG_POOL = Symbol('PG_POOL');
export const VAULT_DB = Symbol('VAULT_DB');

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [EnvService],
      useFactory: (env: EnvService): Pool => createPgPool(env.databaseUrl),
    },
    {
      provide: VAULT_DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool): VaultDatabase => createDb(pool),
    },
  ],
  exports: [PG_POOL, VAULT_DB],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
