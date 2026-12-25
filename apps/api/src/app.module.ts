import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { CsrfGuard } from './common/csrf.guard';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { LoggerModule } from './common/logger.module';
import { VaultThrottlerGuard } from './common/throttler.guard';
import { AppConfigModule } from './config/config.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CredentialsModule } from './modules/credentials/credentials.module';
import { CryptoModule } from './modules/crypto/crypto.module';
import { DatabaseModule } from './modules/database/database.module';
import { HealthModule } from './modules/health/health.module';

@Module({})
export class AppModule {
  static register(rawEnv: Record<string, string | undefined> = process.env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(rawEnv),
        LoggerModule,
        ThrottlerModule.forRoot([
          {
            name: 'default',
            ttl: 60_000,
            limit: 120,
          },
        ]),
        DatabaseModule,
        CryptoModule,
        AuditModule,
        AuthModule,
        CredentialsModule,
        HealthModule,
      ],
      providers: [
        {
          provide: APP_GUARD,
          useClass: VaultThrottlerGuard,
        },
        {
          provide: APP_GUARD,
          useClass: CsrfGuard,
        },
        {
          provide: APP_GUARD,
          useClass: JwtAuthGuard,
        },
      ],
    };
  }
}
