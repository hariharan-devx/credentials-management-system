import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type {
  LoginRequest,
  MfaActivateRequest,
  MfaDisableRequest,
  MfaEnrollRequest,
  MfaLoginVerifyRequest,
  PasswordResetConfirm,
  PasswordResetRequest,
  RegisterRequest,
  UserDto,
} from '@vault/shared';
import type { RequestMetadata } from '../../common/request-context';
import { EnvService } from '../../config/env.service';
import type { DbExecutor, VaultDatabase } from '../../db/client';
import {
  mfaRecoveryCodes,
  passwordResetTokens,
  refreshTokens,
  users,
} from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../crypto/crypto.service';
import { VAULT_DB } from '../database/database.module';
import { MAILER_PORT, type MailerPort } from './mailer.port';
import { MfaService } from './mfa.service';

export interface IssuedSession {
  user: UserDto;
  accessJwt: string;
  refreshToken: string;
  csrfToken: string;
}

export type LoginResult =
  | { mfaRequired: true; mfaChallengeJwt: string }
  | ({ mfaRequired: false } & IssuedSession);

interface MfaPendingJwtPayload {
  sub?: unknown;
  type?: unknown;
  jti?: unknown;
}

const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

function toUserDto(row: {
  id: string;
  email: string;
  mfaEnabled: boolean;
  createdAt: Date;
}): UserDto {
  return {
    id: row.id,
    email: row.email,
    mfaEnabled: row.mfaEnabled,
    createdAt: row.createdAt.toISOString(),
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === '23505' || err.cause?.code === '23505';
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(VAULT_DB) private readonly db: VaultDatabase,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(MAILER_PORT) private readonly mailer: MailerPort,
  ) {}

  generateCsrfToken(): string {
    return this.crypto.generateRandomToken(32);
  }

  async register(dto: RegisterRequest, reqMeta: RequestMetadata): Promise<IssuedSession> {
    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await this.crypto.hashPassword(dto.password);

    try {
      const created = await this.db.transaction(async (tx) => {
        const [insertedUser] = await tx
          .insert(users)
          .values({
            email: dto.email,
            passwordHash,
            mfaEnabled: false,
          })
          .returning();

        if (!insertedUser) {
          throw new Error('Failed to create user record');
        }

        const refreshToken = await this.createRefreshTokenRow(tx, insertedUser.id);

        await this.audit.record(tx, {
          userId: insertedUser.id,
          action: 'AUTH_REGISTER',
          targetType: 'USER',
          targetId: insertedUser.id,
          outcome: 'SUCCESS',
          ipAddress: reqMeta.ipAddress,
          userAgent: reqMeta.userAgent,
        });

        return {
          user: toUserDto(insertedUser),
          refreshToken,
        };
      });

      const accessJwt = await this.signAccessToken(created.user.id);
      return {
        user: created.user,
        accessJwt,
        refreshToken: created.refreshToken,
        csrfToken: this.generateCsrfToken(),
      };
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
  }

  async login(dto: LoginRequest, reqMeta: RequestMetadata): Promise<LoginResult> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (!user) {
      await this.crypto.verifyDummyPassword(dto.password);
      await this.audit.record(this.db, {
        userId: null,
        action: 'AUTH_LOGIN_FAILURE',
        targetType: 'USER',
        targetId: null,
        outcome: 'FAILURE',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { reason: 'unknown_account' },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const validPassword = await this.crypto.verifyPassword(dto.password, user.passwordHash);
    if (!validPassword) {
      await this.audit.record(this.db, {
        userId: user.id,
        action: 'AUTH_LOGIN_FAILURE',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'FAILURE',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { reason: 'invalid_password' },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.mfaEnabled) {
      const mfaChallengeJwt = await this.jwtService.signAsync(
        { sub: user.id, type: 'mfa_pending', jti: randomUUID() },
        { secret: this.env.jwtAccessSecret, expiresIn: 300 },
      );
      return {
        mfaRequired: true,
        mfaChallengeJwt,
      };
    }

    const refreshToken = await this.db.transaction(async (tx) => {
      const rawRefresh = await this.createRefreshTokenRow(tx, user.id);
      await this.audit.record(tx, {
        userId: user.id,
        action: 'AUTH_LOGIN_SUCCESS',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
      });
      return rawRefresh;
    });

    const accessJwt = await this.signAccessToken(user.id);
    return {
      mfaRequired: false,
      user: toUserDto(user),
      accessJwt,
      refreshToken,
      csrfToken: this.generateCsrfToken(),
    };
  }

  async verifyMfaLogin(
    challengeCookie: string | undefined,
    dto: MfaLoginVerifyRequest,
    reqMeta: RequestMetadata,
  ): Promise<IssuedSession> {
    if (!challengeCookie) {
      throw new UnauthorizedException('MFA challenge required');
    }

    let payload: MfaPendingJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<MfaPendingJwtPayload>(challengeCookie, {
        secret: this.env.jwtAccessSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired MFA challenge');
    }

    if (payload.type !== 'mfa_pending' || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid MFA challenge token');
    }

    const userId = payload.sub;
    const txResult = await this.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);

      if (!user || !user.mfaEnabled || !user.mfaSecretEncrypted) {
        return { ok: false as const, userId };
      }

      const method = await this.mfa.verifyTotpOrRecovery(
        tx,
        { id: user.id, mfaSecretEncrypted: user.mfaSecretEncrypted },
        dto.code,
      );

      if (!method) {
        return { ok: false as const, userId: user.id };
      }

      const refreshToken = await this.createRefreshTokenRow(tx, user.id);
      await this.audit.record(tx, {
        userId: user.id,
        action: 'AUTH_LOGIN_SUCCESS',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { mfaMethod: method },
      });

      return {
        ok: true as const,
        user: toUserDto(user),
        refreshToken,
      };
    });

    if (!txResult.ok) {
      await this.audit.record(this.db, {
        userId: txResult.userId,
        action: 'AUTH_LOGIN_FAILURE',
        targetType: 'USER',
        targetId: txResult.userId,
        outcome: 'FAILURE',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
        metadata: { reason: 'invalid_mfa_code' },
      });
      throw new UnauthorizedException('Invalid MFA verification code');
    }

    const accessJwt = await this.signAccessToken(txResult.user.id);
    return {
      user: txResult.user,
      accessJwt,
      refreshToken: txResult.refreshToken,
      csrfToken: this.generateCsrfToken(),
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    reqMeta: RequestMetadata,
  ): Promise<{ accessJwt: string; refreshToken: string }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const tokenHash = this.crypto.hashToken(rawRefreshToken);
    const now = new Date();

    const outcome = await this.db.transaction(async (tx) => {
      const [tokenRow] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .for('update')
        .limit(1);

      if (!tokenRow) {
        return { status: 'invalid' as const };
      }

      if (tokenRow.revokedAt !== null) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.familyId, tokenRow.familyId),
              isNull(refreshTokens.revokedAt),
            ),
          );

        await this.audit.record(tx, {
          userId: tokenRow.userId,
          action: 'AUTH_TOKEN_REUSE_DETECTED',
          targetType: 'SESSION_FAMILY',
          targetId: tokenRow.familyId,
          outcome: 'FAILURE',
          ipAddress: reqMeta.ipAddress,
          userAgent: reqMeta.userAgent,
          metadata: { replayedTokenId: tokenRow.id },
        });

        return { status: 'reuse' as const };
      }

      if (tokenRow.expiresAt <= now) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(eq(refreshTokens.id, tokenRow.id));

        return { status: 'expired' as const };
      }

      const nextId = randomUUID();
      const nextRaw = `${nextId}.${this.crypto.generateRandomToken(32)}`;
      const nextHash = this.crypto.hashToken(nextRaw);
      const nextExpiresAt = new Date(now.getTime() + this.env.jwtRefreshTtlSeconds * 1000);

      await tx.insert(refreshTokens).values({
        id: nextId,
        userId: tokenRow.userId,
        familyId: tokenRow.familyId,
        tokenHash: nextHash,
        expiresAt: nextExpiresAt,
      });

      await tx
        .update(refreshTokens)
        .set({
          revokedAt: now,
          replacedById: nextId,
        })
        .where(eq(refreshTokens.id, tokenRow.id));

      return {
        status: 'ok' as const,
        userId: tokenRow.userId,
        refreshToken: nextRaw,
      };
    });

    if (outcome.status !== 'ok') {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const accessJwt = await this.signAccessToken(outcome.userId);
    return {
      accessJwt,
      refreshToken: outcome.refreshToken,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
    rawAccessJwt: string | undefined,
    reqMeta: RequestMetadata,
  ): Promise<void> {
    if (rawRefreshToken) {
      const tokenHash = this.crypto.hashToken(rawRefreshToken);
      await this.db.transaction(async (tx) => {
        const [tokenRow] = await tx
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, tokenHash))
          .for('update')
          .limit(1);

        if (tokenRow) {
          await tx
            .update(refreshTokens)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(refreshTokens.familyId, tokenRow.familyId),
                isNull(refreshTokens.revokedAt),
              ),
            );

          await this.audit.record(tx, {
            userId: tokenRow.userId,
            action: 'AUTH_LOGOUT',
            targetType: 'SESSION_FAMILY',
            targetId: tokenRow.familyId,
            outcome: 'SUCCESS',
            ipAddress: reqMeta.ipAddress,
            userAgent: reqMeta.userAgent,
          });
        }
      });
      return;
    }

    if (rawAccessJwt) {
      try {
        const payload = await this.jwtService.verifyAsync<{ sub?: unknown; type?: unknown }>(
          rawAccessJwt,
          { secret: this.env.jwtAccessSecret },
        );
        if (payload.type === 'access' && typeof payload.sub === 'string') {
          await this.audit.record(this.db, {
            userId: payload.sub,
            action: 'AUTH_LOGOUT',
            targetType: 'USER',
            targetId: payload.sub,
            outcome: 'SUCCESS',
            ipAddress: reqMeta.ipAddress,
            userAgent: reqMeta.userAgent,
          });
        }
      } catch {
        // Ignore expired/invalid access token during best-effort logout
      }
    }
  }

  async getMe(userId: string): Promise<UserDto> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return toUserDto(user);
  }

  async requestPasswordReset(
    dto: PasswordResetRequest,
    reqMeta: RequestMetadata,
  ): Promise<void> {
    const [user] = await this.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (!user) {
      return;
    }

    const rawToken = this.crypto.generateRandomToken(32);
    const tokenHash = this.crypto.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

    await this.db.transaction(async (tx) => {
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            isNull(passwordResetTokens.usedAt),
          ),
        );

      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        expiresAt,
      });

      await this.audit.record(tx, {
        userId: user.id,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
      });
    });

    await this.mailer.sendPasswordResetEmail({
      to: user.email,
      resetToken: rawToken,
      expiresAt,
    });
  }

  async confirmPasswordReset(
    dto: PasswordResetConfirm,
    reqMeta: RequestMetadata,
  ): Promise<void> {
    const tokenHash = this.crypto.hashToken(dto.token);
    const newPasswordHash = await this.crypto.hashPassword(dto.newPassword);
    const now = new Date();

    const updated = await this.db.transaction(async (tx) => {
      const [resetRow] = await tx
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .for('update')
        .limit(1);

      if (!resetRow || resetRow.usedAt !== null || resetRow.expiresAt <= now) {
        return false;
      }

      await tx
        .update(users)
        .set({
          passwordHash: newPasswordHash,
          updatedAt: now,
        })
        .where(eq(users.id, resetRow.userId));

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.userId, resetRow.userId),
            isNull(passwordResetTokens.usedAt),
          ),
        );

      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(refreshTokens.userId, resetRow.userId),
            isNull(refreshTokens.revokedAt),
          ),
        );

      await this.audit.record(tx, {
        userId: resetRow.userId,
        action: 'AUTH_PASSWORD_RESET',
        targetType: 'USER',
        targetId: resetRow.userId,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
      });

      return true;
    });

    if (!updated) {
      throw new BadRequestException('Invalid or expired password reset token');
    }
  }

  async enrollMfa(
    userId: string,
    dto: MfaEnrollRequest,
  ): Promise<{ otpauthUri: string; manualEntryKey: string }> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const validPassword = await this.crypto.verifyPassword(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!validPassword) {
      throw new UnauthorizedException('Invalid current password');
    }

    if (user.mfaEnabled) {
      throw new ConflictException('MFA is already enabled');
    }

    const { base32Secret, otpauthUri } = this.mfa.generateEnrollmentSecret(user.email);
    const encryptedSecret = this.crypto.encryptMfaSecret(user.id, base32Secret);

    await this.db
      .update(users)
      .set({
        mfaSecretEncrypted: encryptedSecret,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return {
      otpauthUri,
      manualEntryKey: base32Secret,
    };
  }

  async activateMfa(
    userId: string,
    dto: MfaActivateRequest,
    reqMeta: RequestMetadata,
  ): Promise<{ recoveryCodes: string[] }> {
    const recoveryCodes = this.crypto.generateRecoveryCodes(8);
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      if (user.mfaEnabled) {
        throw new ConflictException('MFA is already enabled');
      }

      if (!user.mfaSecretEncrypted) {
        throw new BadRequestException('MFA enrollment has not been initiated');
      }

      const secretBase32 = this.crypto.decryptMfaSecret(user.id, user.mfaSecretEncrypted);
      if (!this.mfa.verifyTotpCode(secretBase32, dto.totpCode)) {
        throw new UnauthorizedException('Invalid verification code');
      }

      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, user.id));
      await tx.insert(mfaRecoveryCodes).values(
        recoveryCodes.map((code) => ({
          userId: user.id,
          codeHash: this.crypto.hashToken(code),
        })),
      );

      await tx
        .update(users)
        .set({
          mfaEnabled: true,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));

      await this.audit.record(tx, {
        userId: user.id,
        action: 'MFA_ENABLED',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
      });
    });

    return { recoveryCodes };
  }

  async disableMfa(
    userId: string,
    dto: MfaDisableRequest,
    reqMeta: RequestMetadata,
  ): Promise<{ mfaEnabled: false }> {
    await this.db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      const validPassword = await this.crypto.verifyPassword(
        dto.currentPassword,
        user.passwordHash,
      );
      if (!validPassword) {
        throw new UnauthorizedException('Invalid current password');
      }

      if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
        throw new BadRequestException('MFA is not enabled');
      }

      const method = await this.mfa.verifyTotpOrRecovery(
        tx,
        { id: user.id, mfaSecretEncrypted: user.mfaSecretEncrypted },
        dto.code,
      );
      if (!method) {
        throw new UnauthorizedException('Invalid MFA verification code');
      }

      await tx
        .update(users)
        .set({
          mfaEnabled: false,
          mfaSecretEncrypted: null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, user.id));

      await this.audit.record(tx, {
        userId: user.id,
        action: 'MFA_DISABLED',
        targetType: 'USER',
        targetId: user.id,
        outcome: 'SUCCESS',
        ipAddress: reqMeta.ipAddress,
        userAgent: reqMeta.userAgent,
      });
    });

    return { mfaEnabled: false };
  }

  private async createRefreshTokenRow(
    tx: DbExecutor,
    userId: string,
    familyId = randomUUID(),
  ): Promise<string> {
    const id = randomUUID();
    const rawToken = `${id}.${this.crypto.generateRandomToken(32)}`;
    const tokenHash = this.crypto.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.env.jwtRefreshTtlSeconds * 1000);

    await tx.insert(refreshTokens).values({
      id,
      userId,
      familyId,
      tokenHash,
      expiresAt,
    });

    return rawToken;
  }

  private async signAccessToken(userId: string): Promise<string> {
    return this.jwtService.signAsync(
      {
        sub: userId,
        type: 'access',
        jti: randomUUID(),
      },
      {
        secret: this.env.jwtAccessSecret,
        expiresIn: this.env.jwtAccessTtlSeconds,
      },
    );
  }
}
