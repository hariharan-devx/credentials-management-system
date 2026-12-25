import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DevInMemoryMailer, MAILER_PORT } from './mailer.port';
import { MfaService } from './mfa.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    MfaService,
    DevInMemoryMailer,
    {
      provide: MAILER_PORT,
      useExisting: DevInMemoryMailer,
    },
  ],
  exports: [JwtModule, AuthService, DevInMemoryMailer, MAILER_PORT],
})
export class AuthModule {}
