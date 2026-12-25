import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  buildMaskedPreview,
  getPayloadSchemaForType,
  UpdateCredentialMetadataSchema,
  type CreateCredentialRequest,
  type CredentialMetadata,
  type CredentialTypedPayload,
  type CredentialType,
  type ListCredentialsQuery,
  type RevealCredentialRequest,
} from '@vault/shared';
import type { RequestMetadata } from '../../common/request-context';
import {
  formatZodIssues,
  ZodValidationException,
} from '../../common/zod-validation.pipe';
import type { VaultDatabase } from '../../db/client';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../crypto/crypto.service';
import { VAULT_DB } from '../database/database.module';
import {
  CredentialsRepository,
  type UpdateCredentialInput,
} from './credentials.repository';

export const UpdateCredentialRequestSchema = UpdateCredentialMetadataSchema.extend({
  payload: z.unknown().optional(),
}).strict();

export type UpdateCredentialRequest = z.infer<typeof UpdateCredentialRequestSchema>;

@Injectable()
export class CredentialsService {
  constructor(
    @Inject(VAULT_DB) private readonly db: VaultDatabase,
    @Inject(CredentialsRepository) private readonly repo: CredentialsRepository,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(
    userId: string,
    query: ListCredentialsQuery,
  ): Promise<{
    items: CredentialMetadata[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const { items, total } = await this.repo.listMetadata(userId, query);
    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async create(
    userId: string,
    dto: CreateCredentialRequest,
    reqMeta: RequestMetadata,
  ): Promise<CredentialMetadata> {
    const credentialId = randomUUID();
    const typedInput = {
      type: dto.type,
      payload: dto.payload,
    } as CredentialTypedPayload;

    const maskedPreview = buildMaskedPreview(typedInput);
    const envelope = this.crypto.encryptCredentialPayload({
      userId,
      credentialId,
      type: dto.type,
      payload: dto.payload,
    });

    return this.db.transaction(async (tx) => {
      const created = await this.repo.insert(tx, {
        id: credentialId,
        userId,
        type: dto.type,
        name: dto.name,
        description: dto.description ?? null,
        tags: dto.tags ?? [],
        maskedPreview,
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
        wrappedDek: envelope.wrappedDek,
        dekIv: envelope.dekIv,
        dekAuthTag: envelope.dekAuthTag,
        keyVersion: envelope.keyVersion,
      });

      await this.audit.record(tx, {
        userId,
        action: 'CREDENTIAL_CREATED',
        targetType: 'CREDENTIAL',
        targetId: credentialId,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { type: dto.type },
      });

      return created;
    });
  }

  async getById(userId: string, id: string): Promise<CredentialMetadata> {
    const item = await this.repo.findMetadataById(userId, id);
    if (!item) {
      throw new NotFoundException('Credential not found');
    }
    return item;
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateCredentialRequest,
    reqMeta: RequestMetadata,
  ): Promise<CredentialMetadata> {
    return this.db.transaction(async (tx) => {
      const existing = await this.repo.findFullByIdForUpdate(tx, userId, id);
      if (!existing) {
        throw new NotFoundException('Credential not found');
      }

      const patch: UpdateCredentialInput = {
        updatedAt: new Date(),
      };
      const updatedFields: string[] = [];

      if (dto.name !== undefined) {
        patch.name = dto.name;
        updatedFields.push('name');
      }
      if (dto.description !== undefined) {
        patch.description = dto.description;
        updatedFields.push('description');
      }
      if (dto.tags !== undefined) {
        patch.tags = dto.tags;
        updatedFields.push('tags');
      }

      if (dto.payload !== undefined) {
        const payloadSchema = getPayloadSchemaForType(existing.type);
        const parsedPayload = payloadSchema.safeParse(dto.payload);
        if (!parsedPayload.success) {
          const issues = formatZodIssues(parsedPayload.error.issues).map((issue) => ({
            path: issue.path === 'body' ? 'payload' : `payload.${issue.path}`,
            message: issue.message,
          }));
          throw new ZodValidationException(issues);
        }

        const typedInput = {
          type: existing.type,
          payload: parsedPayload.data,
        } as CredentialTypedPayload;

        patch.maskedPreview = buildMaskedPreview(typedInput);
        const envelope = this.crypto.encryptCredentialPayload({
          userId,
          credentialId: existing.id,
          type: existing.type,
          payload: parsedPayload.data,
        });
        patch.ciphertext = envelope.ciphertext;
        patch.iv = envelope.iv;
        patch.authTag = envelope.authTag;
        patch.wrappedDek = envelope.wrappedDek;
        patch.dekIv = envelope.dekIv;
        patch.dekAuthTag = envelope.dekAuthTag;
        patch.keyVersion = envelope.keyVersion;
        updatedFields.push('payload');
      }

      const updated = await this.repo.updateOwned(tx, userId, id, patch);
      if (!updated) {
        throw new NotFoundException('Credential not found');
      }

      await this.audit.record(tx, {
        userId,
        action: 'CREDENTIAL_UPDATED',
        targetType: 'CREDENTIAL',
        targetId: existing.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { type: existing.type, updatedFields },
      });

      return updated;
    });
  }

  async remove(
    userId: string,
    id: string,
    reqMeta: RequestMetadata,
  ): Promise<{ deleted: true; id: string }> {
    return this.db.transaction(async (tx) => {
      const deleted = await this.repo.deleteOwned(tx, userId, id);
      if (!deleted) {
        throw new NotFoundException('Credential not found');
      }

      await this.audit.record(tx, {
        userId,
        action: 'CREDENTIAL_DELETED',
        targetType: 'CREDENTIAL',
        targetId: deleted.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { type: deleted.type },
      });

      return { deleted: true, id: deleted.id };
    });
  }

  async reveal(
    userId: string,
    id: string,
    dto: RevealCredentialRequest,
    reqMeta: RequestMetadata,
  ): Promise<{ id: string; type: CredentialType; payload: unknown }> {
    return this.db.transaction(async (tx) => {
      const row = await this.repo.findFullById(tx, userId, id);
      if (!row) {
        throw new NotFoundException('Credential not found');
      }

      const payload = this.crypto.decryptCredentialPayload({
        userId,
        credentialId: row.id,
        type: row.type,
        envelope: {
          ciphertext: row.ciphertext,
          iv: row.iv,
          authTag: row.authTag,
          wrappedDek: row.wrappedDek,
          dekIv: row.dekIv,
          dekAuthTag: row.dekAuthTag,
          keyVersion: row.keyVersion,
        },
      });

      await this.audit.record(tx, {
        userId,
        action: dto.intent === 'copy' ? 'CREDENTIAL_COPIED' : 'CREDENTIAL_REVEALED',
        targetType: 'CREDENTIAL',
        targetId: row.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { type: row.type, intent: dto.intent },
      });

      return {
        id: row.id,
        type: row.type,
        payload,
      };
    });
  }
}
