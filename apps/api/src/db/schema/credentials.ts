import { desc, sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { credentialTypeEnum } from './enums';
import { users } from './users';

export const credentials = pgTable(
  'credentials',
  {
    // Generated in service prior to INSERT so AAD can bind credentialId deterministically
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: credentialTypeEnum('type').notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: varchar('description', { length: 500 }),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    maskedPreview: varchar('masked_preview', { length: 64 }).notNull(),
    ciphertext: text('ciphertext').notNull(),
    iv: varchar('iv', { length: 32 }).notNull(),
    authTag: varchar('auth_tag', { length: 32 }).notNull(),
    wrappedDek: text('wrapped_dek').notNull(),
    dekIv: varchar('dek_iv', { length: 32 }).notNull(),
    dekAuthTag: varchar('dek_auth_tag', { length: 32 }).notNull(),
    keyVersion: integer('key_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_credentials_user_updated').on(table.userId, desc(table.updatedAt)),
    index('idx_credentials_user_type').on(table.userId, table.type),
    index('idx_credentials_tags_gin').using('gin', table.tags),
  ],
);
