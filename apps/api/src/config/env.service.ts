import { Inject, Injectable } from '@nestjs/common';
import type { ParsedEnv } from './env.schema';

export const ENV_CONFIG = Symbol('ENV_CONFIG');

@Injectable()
export class EnvService {
  constructor(@Inject(ENV_CONFIG) private readonly config: ParsedEnv) {}

  get databaseUrl(): string {
    return this.config.databaseUrl;
  }

  get nodeEnv(): 'development' | 'test' | 'production' {
    return this.config.nodeEnv;
  }

  get isProduction(): boolean {
    return this.config.nodeEnv === 'production';
  }

  get port(): number {
    return this.config.port;
  }

  get corsOrigins(): string[] {
    return this.config.corsOrigins;
  }

  get cookieSecure(): boolean {
    return this.config.cookieSecure;
  }

  get jwtAccessSecret(): string {
    return this.config.jwtAccessSecret;
  }

  get jwtAccessTtlSeconds(): number {
    return this.config.jwtAccessTtlSeconds;
  }

  get jwtRefreshTtlSeconds(): number {
    return this.config.jwtRefreshTtlSeconds;
  }

  get kekActiveVersion(): number {
    return this.config.kekActiveVersion;
  }

  get kekKeys(): Map<number, Buffer> {
    return this.config.kekKeys;
  }

  getKekForVersion(version: number): Buffer {
    const key = this.config.kekKeys.get(version);
    if (!key) {
      throw new Error(`Missing KEK for version ${version}`);
    }
    return key;
  }

  get uiRevealTimeoutSeconds(): number {
    return this.config.uiRevealTimeoutSeconds;
  }
}
