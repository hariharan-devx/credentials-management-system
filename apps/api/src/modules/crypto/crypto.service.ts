import { Inject, Injectable } from '@nestjs/common';
import * as nodeCrypto from 'node:crypto';
import type { CredentialType } from '@vault/shared';
import { EnvService } from '../../config/env.service';

type Argon2Parameters = {
  message: string | Buffer;
  nonce: Buffer;
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
};

type Argon2Fn = (
  algorithm: 'argon2id' | 'argon2i' | 'argon2d',
  parameters: Argon2Parameters,
  callback: (err: Error | null, derivedKey: Buffer) => void,
) => void;

const argon2Async = (nodeCrypto as unknown as { argon2?: Argon2Fn }).argon2;

const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_SALT_LENGTH = 16;

// Constant dummy hash used to equalize timing when a login email does not exist.
const DUMMY_ARGON2ID_HASH =
  '$argon2id$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  authTag: string;
  wrappedDek: string;
  dekIv: string;
  dekAuthTag: string;
  keyVersion: number;
}

interface EncryptedMfaBlob {
  v: number;
  iv: string;
  ct: string;
  tag: string;
}

function runArgon2id(
  password: string,
  salt: Buffer,
  memory: number,
  passes: number,
  parallelism: number,
  tagLength: number,
): Promise<Buffer> {
  if (typeof argon2Async !== 'function') {
    return Promise.reject(new Error('Node.js crypto.argon2 is not available in this runtime'));
  }

  return new Promise((resolve, reject) => {
    argon2Async(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory,
        passes,
        parallelism,
        tagLength,
      },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

@Injectable()
export class CryptoService {
  constructor(@Inject(EnvService) private readonly env: EnvService) {}

  encryptCredentialPayload(params: {
    userId: string;
    credentialId: string;
    type: CredentialType;
    payload: unknown;
  }): EncryptedEnvelope {
    const keyVersion = this.env.kekActiveVersion;
    const kek = this.env.getKekForVersion(keyVersion);
    const dek = nodeCrypto.randomBytes(32);
    const iv = nodeCrypto.randomBytes(12);
    const dekIv = nodeCrypto.randomBytes(12);

    try {
      const payloadAad = Buffer.from(
        `${params.userId}:${params.credentialId}:${params.type}:${keyVersion}`,
        'utf8',
      );
      const plaintext = Buffer.from(JSON.stringify(params.payload), 'utf8');

      const payloadCipher = nodeCrypto.createCipheriv('aes-256-gcm', dek, iv);
      payloadCipher.setAAD(payloadAad);
      const ciphertextBuf = Buffer.concat([
        payloadCipher.update(plaintext),
        payloadCipher.final(),
      ]);
      const authTagBuf = payloadCipher.getAuthTag();
      plaintext.fill(0);

      const dekAad = Buffer.from(`${params.userId}:dek:${keyVersion}`, 'utf8');
      const dekCipher = nodeCrypto.createCipheriv('aes-256-gcm', kek, dekIv);
      dekCipher.setAAD(dekAad);
      const wrappedDekBuf = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
      const dekAuthTagBuf = dekCipher.getAuthTag();

      return {
        ciphertext: ciphertextBuf.toString('base64'),
        iv: iv.toString('base64'),
        authTag: authTagBuf.toString('base64'),
        wrappedDek: wrappedDekBuf.toString('base64'),
        dekIv: dekIv.toString('base64'),
        dekAuthTag: dekAuthTagBuf.toString('base64'),
        keyVersion,
      };
    } finally {
      dek.fill(0);
    }
  }

  decryptCredentialPayload<T = unknown>(params: {
    userId: string;
    credentialId: string;
    type: CredentialType;
    envelope: EncryptedEnvelope;
  }): T {
    const { envelope } = params;
    const kek = this.env.getKekForVersion(envelope.keyVersion);

    let dek: Buffer | null = null;
    try {
      const dekAad = Buffer.from(`${params.userId}:dek:${envelope.keyVersion}`, 'utf8');
      const dekDecipher = nodeCrypto.createDecipheriv(
        'aes-256-gcm',
        kek,
        Buffer.from(envelope.dekIv, 'base64'),
      );
      dekDecipher.setAAD(dekAad);
      dekDecipher.setAuthTag(Buffer.from(envelope.dekAuthTag, 'base64'));
      dek = Buffer.concat([
        dekDecipher.update(Buffer.from(envelope.wrappedDek, 'base64')),
        dekDecipher.final(),
      ]);

      const payloadAad = Buffer.from(
        `${params.userId}:${params.credentialId}:${params.type}:${envelope.keyVersion}`,
        'utf8',
      );
      const payloadDecipher = nodeCrypto.createDecipheriv(
        'aes-256-gcm',
        dek,
        Buffer.from(envelope.iv, 'base64'),
      );
      payloadDecipher.setAAD(payloadAad);
      payloadDecipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
      const plaintextBuf = Buffer.concat([
        payloadDecipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        payloadDecipher.final(),
      ]);

      const jsonText = plaintextBuf.toString('utf8');
      plaintextBuf.fill(0);
      return JSON.parse(jsonText) as T;
    } finally {
      if (dek) {
        dek.fill(0);
      }
    }
  }

  encryptMfaSecret(userId: string, secretBase32: string): string {
    const keyVersion = this.env.kekActiveVersion;
    const kek = this.env.getKekForVersion(keyVersion);
    const iv = nodeCrypto.randomBytes(12);
    const aad = Buffer.from(`${userId}:mfa:${keyVersion}`, 'utf8');

    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', kek, iv);
    cipher.setAAD(aad);
    const ct = Buffer.concat([
      cipher.update(Buffer.from(secretBase32, 'utf8')),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    const packed: EncryptedMfaBlob = {
      v: keyVersion,
      iv: iv.toString('base64'),
      ct: ct.toString('base64'),
      tag: tag.toString('base64'),
    };
    return JSON.stringify(packed);
  }

  decryptMfaSecret(userId: string, encryptedBlob: string): string {
    const parsed = JSON.parse(encryptedBlob) as EncryptedMfaBlob;
    const kek = this.env.getKekForVersion(parsed.v);
    const aad = Buffer.from(`${userId}:mfa:${parsed.v}`, 'utf8');

    const decipher = nodeCrypto.createDecipheriv(
      'aes-256-gcm',
      kek,
      Buffer.from(parsed.iv, 'base64'),
    );
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.ct, 'base64')),
      decipher.final(),
    ]);
    const value = plaintext.toString('utf8');
    plaintext.fill(0);
    return value;
  }

  async hashPassword(password: string): Promise<string> {
    const salt = nodeCrypto.randomBytes(ARGON2_SALT_LENGTH);
    const derived = await runArgon2id(
      password,
      salt,
      ARGON2_MEMORY_KIB,
      ARGON2_PASSES,
      ARGON2_PARALLELISM,
      ARGON2_TAG_LENGTH,
    );
    try {
      return `$argon2id$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${salt.toString('base64')}$${derived.toString('base64')}`;
    } finally {
      derived.fill(0);
    }
  }

  async verifyPassword(password: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split('$');
    // Expected: ['', 'argon2id', 'm=65536,t=3,p=1', '<salt_b64>', '<hash_b64>']
    if (parts.length !== 5 || parts[1] !== 'argon2id') {
      return false;
    }

    const paramPart = parts[2] ?? '';
    const saltPart = parts[3] ?? '';
    const hashPart = parts[4] ?? '';

    const match = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(paramPart);
    if (!match) {
      return false;
    }

    const memory = Number(match[1]);
    const passes = Number(match[2]);
    const parallelism = Number(match[3]);
    const salt = Buffer.from(saltPart, 'base64');
    const expectedHash = Buffer.from(hashPart, 'base64');

    if (salt.length === 0 || expectedHash.length === 0) {
      return false;
    }

    const derived = await runArgon2id(
      password,
      salt,
      memory,
      passes,
      parallelism,
      expectedHash.length,
    );
    try {
      if (derived.length !== expectedHash.length) {
        return false;
      }
      return nodeCrypto.timingSafeEqual(derived, expectedHash);
    } finally {
      derived.fill(0);
    }
  }

  async verifyDummyPassword(password: string): Promise<void> {
    await this.verifyPassword(password, DUMMY_ARGON2ID_HASH);
  }

  hashToken(token: string): string {
    return nodeCrypto.createHash('sha256').update(token, 'utf8').digest('hex');
  }

  generateRandomToken(byteLength = 32): string {
    return nodeCrypto.randomBytes(byteLength).toString('base64url');
  }

  generateRecoveryCodes(count = 8): string[] {
    const codes = new Set<string>();
    while (codes.size < count) {
      const bytes = nodeCrypto.randomBytes(8);
      let raw = '';
      for (let i = 0; i < 8; i++) {
        const byte = bytes[i] ?? 0;
        raw += RECOVERY_CODE_ALPHABET[byte % RECOVERY_CODE_ALPHABET.length];
      }
      codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
    }
    return [...codes];
  }

  timingSafeEqualStrings(a: string, b: string): boolean {
    const digestA = nodeCrypto.createHash('sha256').update(a, 'utf8').digest();
    const digestB = nodeCrypto.createHash('sha256').update(b, 'utf8').digest();
    return nodeCrypto.timingSafeEqual(digestA, digestB) && a.length === b.length;
  }
}
