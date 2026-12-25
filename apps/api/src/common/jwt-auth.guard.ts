import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { EnvService } from '../config/env.service';
import type { VaultDatabase } from '../db/client';
import { users } from '../db/schema';
import { VAULT_DB } from '../modules/database/database.module';
import { IS_PUBLIC_KEY, type RequestWithUser } from './decorators';

export const ACCESS_COOKIE_NAME = 'vault_access';

interface AccessJwtPayload {
  sub?: unknown;
  type?: unknown;
  jti?: unknown;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(VAULT_DB) private readonly db: VaultDatabase,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithUser>();
    const token = req.cookies?.[ACCESS_COOKIE_NAME];
    if (typeof token !== 'string' || token.length === 0) {
      throw new UnauthorizedException('Authentication required');
    }

    let payload: AccessJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessJwtPayload>(token, {
        secret: this.env.jwtAccessSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired session');
    }

    if (
      payload.type !== 'access' ||
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      throw new UnauthorizedException('Invalid session token');
    }

    const [user] = await this.db
      .select({
        id: users.id,
        email: users.email,
        mfaEnabled: users.mfaEnabled,
      })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('Session user no longer exists');
    }

    req.user = {
      id: user.id,
      email: user.email,
      mfaEnabled: user.mfaEnabled,
      jti: payload.jti,
    };
    return true;
  }
}
