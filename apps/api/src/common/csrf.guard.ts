import {
  ForbiddenException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { EnvService } from '../config/env.service';
import { CryptoService } from '../modules/crypto/crypto.service';
import { SKIP_CSRF_KEY } from './decorators';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_COOKIE_NAME = 'vault_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

function extractOrigin(rawHeader: string): string | null {
  try {
    return new URL(rawHeader).origin;
  } catch {
    return null;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(EnvService) private readonly env: EnvService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const skipCsrf = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skipCsrf) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    const originHeader = req.get('origin');
    const refererHeader = req.get('referer');

    if (originHeader) {
      const parsedOrigin = extractOrigin(originHeader);
      if (!parsedOrigin || !this.env.corsOrigins.includes(parsedOrigin)) {
        throw new ForbiddenException('Origin not allowed');
      }
    } else if (refererHeader) {
      const parsedReferer = extractOrigin(refererHeader);
      if (!parsedReferer || !this.env.corsOrigins.includes(parsedReferer)) {
        throw new ForbiddenException('Referer not allowed');
      }
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.get(CSRF_HEADER_NAME);

    if (
      typeof cookieToken !== 'string' ||
      typeof headerToken !== 'string' ||
      cookieToken.length === 0 ||
      headerToken.length === 0
    ) {
      throw new ForbiddenException('Missing CSRF token');
    }

    if (!this.crypto.timingSafeEqualStrings(cookieToken, headerToken)) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    return true;
  }
}
