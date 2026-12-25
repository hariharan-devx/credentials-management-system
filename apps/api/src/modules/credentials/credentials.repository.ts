import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { CredentialMetadata, CredentialType, ListCredentialsQuery } from '@vault/shared';
import type { DbExecutor, VaultDatabase } from '../../db/client';
import { credentials } from '../../db/schema';
import { VAULT_DB } from '../database/database.module';

export interface CredentialMetadataRow {
  id: string;
  type: CredentialType;
  name: string;
  description: string | null;
  tags: string[];
  maskedPreview: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CredentialFullRow = typeof credentials.$inferSelect;

export interface InsertCredentialInput {
  id: string;
  userId: string;
  type: CredentialType;
  name: string;
  description: string | null;
  tags: string[];
  maskedPreview: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  wrappedDek: string;
  dekIv: string;
  dekAuthTag: string;
  keyVersion: number;
}

export interface UpdateCredentialInput {
  name?: string;
  description?: string | null;
  tags?: string[];
  maskedPreview?: string;
  ciphertext?: string;
  iv?: string;
  authTag?: string;
  wrappedDek?: string;
  dekIv?: string;
  dekAuthTag?: string;
  keyVersion?: number;
  updatedAt: Date;
}

const METADATA_COLUMNS = {
  id: credentials.id,
  type: credentials.type,
  name: credentials.name,
  description: credentials.description,
  tags: credentials.tags,
  maskedPreview: credentials.maskedPreview,
  createdAt: credentials.createdAt,
  updatedAt: credentials.updatedAt,
};

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function toCredentialMetadata(row: CredentialMetadataRow): CredentialMetadata {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    description: row.description,
    tags: row.tags,
    maskedPreview: row.maskedPreview,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class CredentialsRepository {
  constructor(@Inject(VAULT_DB) private readonly db: VaultDatabase) {}

  async listMetadata(
    userId: string,
    query: ListCredentialsQuery,
  ): Promise<{ items: CredentialMetadata[]; total: number }> {
    const conditions: SQL[] = [eq(credentials.userId, userId)];

    if (query.type) {
      conditions.push(eq(credentials.type, query.type));
    }

    if (query.tag) {
      conditions.push(sql`${credentials.tags} @> ARRAY[${query.tag}]::text[]`);
    }

    if (query.q && query.q.length > 0) {
      const pattern = `%${escapeIlikePattern(query.q)}%`;
      const searchCond = or(
        ilike(credentials.name, pattern),
        ilike(credentials.description, pattern),
      );
      if (searchCond) {
        conditions.push(searchCond);
      }
    }

    const whereClause = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows] = await Promise.all([
      this.db
        .select(METADATA_COLUMNS)
        .from(credentials)
        .where(whereClause)
        .orderBy(desc(credentials.updatedAt), desc(credentials.id))
        .limit(query.limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(credentials)
        .where(whereClause),
    ]);

    const total = Number(totalRows[0]?.total ?? 0);
    return {
      items: rows.map(toCredentialMetadata),
      total,
    };
  }

  async findMetadataById(
    userId: string,
    id: string,
  ): Promise<CredentialMetadata | null> {
    const [row] = await this.db
      .select(METADATA_COLUMNS)
      .from(credentials)
      .where(and(eq(credentials.id, id), eq(credentials.userId, userId)))
      .limit(1);

    return row ? toCredentialMetadata(row) : null;
  }

  async findFullByIdForUpdate(
    tx: DbExecutor,
    userId: string,
    id: string,
  ): Promise<CredentialFullRow | null> {
    const [row] = await tx
      .select()
      .from(credentials)
      .where(and(eq(credentials.id, id), eq(credentials.userId, userId)))
      .for('update')
      .limit(1);

    return row ?? null;
  }

  async findFullById(
    tx: DbExecutor,
    userId: string,
    id: string,
  ): Promise<CredentialFullRow | null> {
    const [row] = await tx
      .select()
      .from(credentials)
      .where(and(eq(credentials.id, id), eq(credentials.userId, userId)))
      .limit(1);

    return row ?? null;
  }

  async insert(
    tx: DbExecutor,
    input: InsertCredentialInput,
  ): Promise<CredentialMetadata> {
    const [row] = await tx
      .insert(credentials)
      .values(input)
      .returning(METADATA_COLUMNS);

    if (!row) {
      throw new Error('Failed to insert credential');
    }
    return toCredentialMetadata(row);
  }

  async updateOwned(
    tx: DbExecutor,
    userId: string,
    id: string,
    patch: UpdateCredentialInput,
  ): Promise<CredentialMetadata | null> {
    const [row] = await tx
      .update(credentials)
      .set(patch)
      .where(and(eq(credentials.id, id), eq(credentials.userId, userId)))
      .returning(METADATA_COLUMNS);

    return row ? toCredentialMetadata(row) : null;
  }

  async deleteOwned(
    tx: DbExecutor,
    userId: string,
    id: string,
  ): Promise<{ id: string; type: CredentialType } | null> {
    const [deleted] = await tx
      .delete(credentials)
      .where(and(eq(credentials.id, id), eq(credentials.userId, userId)))
      .returning({ id: credentials.id, type: credentials.type });

    return deleted ?? null;
  }
}
