import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import * as OTPAuth from 'otpauth';
import type { DbExecutor } from '../../db/client';
import { mfaRecoveryCodes } from '../../db/schema';
import { CryptoService } from '../crypto/crypto.service';

@Injectable()
export class MfaService {
  constructor(@Inject(CryptoService) private readonly crypto: CryptoService) {}

  generateEnrollmentSecret(email: string): { base32Secret: string; otpauthUri: string } {
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: 'Vault',
      label: email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
    return {
      base32Secret: secret.base32,
      otpauthUri: totp.toString(),
    };
  }

  verifyTotpCode(base32Secret: string, code: string): boolean {
    if (!/^\d{6}$/.test(code)) {
      return false;
    }
    const totp = new OTPAuth.TOTP({
      issuer: 'Vault',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32Secret),
    });
    return totp.validate({ token: code, window: 1 }) !== null;
  }

  async consumeRecoveryCode(
    tx: DbExecutor,
    userId: string,
    rawCode: string,
  ): Promise<boolean> {
    const normalized = rawCode.trim().toUpperCase();
    const codeHash = this.crypto.hashToken(normalized);

    const updated = await tx
      .update(mfaRecoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(mfaRecoveryCodes.userId, userId),
          eq(mfaRecoveryCodes.codeHash, codeHash),
          isNull(mfaRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: mfaRecoveryCodes.id });

    return updated.length === 1;
  }

  async verifyTotpOrRecovery(
    tx: DbExecutor,
    user: { id: string; mfaSecretEncrypted: string },
    code: string,
  ): Promise<'totp' | 'recovery' | null> {
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
      const secretBase32 = this.crypto.decryptMfaSecret(user.id, user.mfaSecretEncrypted);
      return this.verifyTotpCode(secretBase32, trimmed) ? 'totp' : null;
    }

    const usedRecovery = await this.consumeRecoveryCode(tx, user.id, trimmed);
    return usedRecovery ? 'recovery' : null;
  }
}
