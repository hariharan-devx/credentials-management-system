import { Injectable } from '@nestjs/common';
import { redactSensitiveData } from '../../common/redaction';
import type { DbExecutor } from '../../db/client';
import { auditLogs } from '../../db/schema';

export type AuditAction =
  | 'AUTH_REGISTER'
  | 'AUTH_LOGIN_SUCCESS'
  | 'AUTH_LOGIN_FAILURE'
  | 'AUTH_LOGOUT'
  | 'AUTH_TOKEN_REUSE_DETECTED'
  | 'AUTH_PASSWORD_RESET_REQUESTED'
  | 'AUTH_PASSWORD_RESET'
  | 'MFA_ENABLED'
  | 'MFA_DISABLED'
  | 'CREDENTIAL_CREATED'
  | 'CREDENTIAL_UPDATED'
  | 'CREDENTIAL_DELETED'
  | 'CREDENTIAL_REVEALED'
  | 'CREDENTIAL_COPIED';

export type AuditTargetType = 'USER' | 'SESSION_FAMILY' | 'CREDENTIAL';
export type AuditOutcome = 'SUCCESS' | 'FAILURE';

export interface AuditEventInput {
  userId?: string | null;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId?: string | null;
  outcome: AuditOutcome;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  async record(dbOrTx: DbExecutor, event: AuditEventInput): Promise<void> {
    const sanitizedMetadata = (redactSensitiveData(event.metadata ?? {}) ?? {}) as Record<
      string,
      unknown
    >;

    await dbOrTx.insert(auditLogs).values({
      userId: event.userId ?? null,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId ?? null,
      outcome: event.outcome,
      ipAddress: event.ipAddress ? event.ipAddress.slice(0, 64) : null,
      userAgent: event.userAgent ? event.userAgent.slice(0, 256) : null,
      metadataJson: sanitizedMetadata,
    });
  }
}
