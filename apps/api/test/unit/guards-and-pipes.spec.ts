import { ForbiddenException, HttpStatus, type ArgumentsHost, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CreateCredentialSchema, RegisterRequestSchema } from '@vault/shared';
import { CsrfGuard } from '../../src/common/csrf.guard';
import { RedactingExceptionFilter } from '../../src/common/redacting-exception.filter';
import { RedactingLogger } from '../../src/common/redacting-logger';
import {
  UuidValidationPipe,
  ZodValidationException,
  ZodValidationPipe,
} from '../../src/common/zod-validation.pipe';
import { VaultThrottlerGuard } from '../../src/common/throttler.guard';
import { parseEnv } from '../../src/config/env.schema';
import { EnvService } from '../../src/config/env.service';
import { CryptoService } from '../../src/modules/crypto/crypto.service';

function makeEnvService(nodeEnv: 'test' | 'production' = 'test'): EnvService {
  return new EnvService(
    parseEnv({
      DATABASE_URL: 'postgresql://vault:vault_dev_password@localhost:5432/vault_db',
      NODE_ENV: nodeEnv,
      PORT: '3001',
      CORS_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      JWT_ACCESS_SECRET: 'a-very-long-random-jwt-secret-key-at-least-32-chars',
      JWT_ACCESS_TTL_SECONDS: '900',
      JWT_REFRESH_TTL_SECONDS: '604800',
      VAULT_KEK_ACTIVE_VERSION: '1',
      VAULT_KEK_KEYS_JSON: JSON.stringify({ '1': randomBytes(32).toString('base64') }),
    }),
  );
}

function makeExecutionContext(opts: {
  method: string;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  skipCsrf?: boolean;
}): ExecutionContext {
  const headers = Object.fromEntries(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const req = {
    method: opts.method,
    cookies: opts.cookies ?? {},
    get: (name: string) => headers[name.toLowerCase()],
  };
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('ZodValidationPipe & UuidValidationPipe', () => {
  it('rejects unknown fields via .strict() schemas with structured VALIDATION_ERROR details', () => {
    const pipe = new ZodValidationPipe(RegisterRequestSchema);
    expect(() =>
      pipe.transform({
        email: 'user@example.com',
        password: 'StrongPassword!123',
        isAdmin: true,
      }),
    ).toThrow(ZodValidationException);
  });

  it('rejects invalid discriminated union payload in CreateCredentialSchema', () => {
    const pipe = new ZodValidationPipe(CreateCredentialSchema);
    try {
      pipe.transform({
        type: 'OAUTH2_CLIENT',
        name: 'GitHub OAuth',
        payload: {
          clientId: 'cid',
          tokenUrl: 'https://github.com/login/oauth/access_token',
        },
      });
      expect.unreachable('Expected validation error');
    } catch (err) {
      expect(err).toBeInstanceOf(ZodValidationException);
      const zodErr = err as ZodValidationException;
      expect(zodErr.details.some((d) => d.path.includes('clientSecret'))).toBe(true);
    }
  });

  it('rejects malformed UUID params', () => {
    const pipe = new UuidValidationPipe();
    expect(() => pipe.transform('not-a-uuid')).toThrow(ZodValidationException);
    expect(pipe.transform('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
  });
});

describe('CsrfGuard', () => {
  const env = makeEnvService();
  const crypto = new CryptoService(env);

  it('allows safe GET requests without CSRF tokens', () => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    const guard = new CsrfGuard(reflector, env, crypto);
    expect(guard.canActivate(makeExecutionContext({ method: 'GET' }))).toBe(true);
  });

  it('rejects POST missing CSRF cookie or header', () => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    const guard = new CsrfGuard(reflector, env, crypto);
    expect(() =>
      guard.canActivate(
        makeExecutionContext({
          method: 'POST',
          cookies: { vault_csrf: 'token-abc' },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects POST with untrusted Origin even if CSRF token matches', () => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    const guard = new CsrfGuard(reflector, env, crypto);
    expect(() =>
      guard.canActivate(
        makeExecutionContext({
          method: 'POST',
          headers: {
            origin: 'https://evil.attacker.com',
            'x-csrf-token': 'token-abc',
          },
          cookies: { vault_csrf: 'token-abc' },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows POST with trusted Origin and matching CSRF cookie & header', () => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    const guard = new CsrfGuard(reflector, env, crypto);
    expect(
      guard.canActivate(
        makeExecutionContext({
          method: 'POST',
          headers: {
            origin: 'http://localhost:5173',
            'x-csrf-token': 'token-abc',
          },
          cookies: { vault_csrf: 'token-abc' },
        }),
      ),
    ).toBe(true);
  });
});

describe('RedactingExceptionFilter', () => {
  it('formats 500 errors without leaking internal secrets or stack traces in response', () => {
    const env = makeEnvService('production');
    const logger = new RedactingLogger();
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const filter = new RedactingExceptionFilter(logger, env);

    const statusMock = vi.fn().mockReturnThis();
    const jsonMock = vi.fn();
    const setHeaderMock = vi.fn();

    const host = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/v1/credentials',
          header: () => undefined,
        }),
        getResponse: () => ({
          setHeader: setHeaderMock,
          status: statusMock,
          json: jsonMock,
        }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new Error('DB crash with Bearer secretJwt123456789'), host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = jsonMock.mock.calls[0]?.[0] as { error: { code: string; message: string; requestId: string } };
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(body.error.message).toBe('Internal server error');
    expect(body.error.requestId).toBeDefined();
    expect(JSON.stringify(body)).not.toContain('secretJwt');
    expect(errorSpy).toHaveBeenCalled();
    const logged = JSON.stringify(errorSpy.mock.calls[0]);
    expect(logged).not.toContain('secretJwt');
    expect(logged).not.toContain('"stack"');
  });
});

describe('VaultThrottlerGuard', () => {
  it('tracks authenticated requests by user:<id> and login requests by ip-email', async () => {
    const guard = Object.create(VaultThrottlerGuard.prototype) as {
      getTracker(req: Record<string, unknown>): Promise<string>;
    };

    const userTracker = await guard.getTracker({
      ip: '127.0.0.1',
      path: '/api/v1/credentials/123/reveal',
      user: { id: 'user-uuid-1' },
    });
    expect(userTracker).toBe('user:user-uuid-1');

    const loginTracker = await guard.getTracker({
      ip: '127.0.0.1',
      path: '/api/v1/auth/login',
      body: { email: 'Alice@Example.com' },
    });
    expect(loginTracker).toBe('ip-email:127.0.0.1:alice@example.com');
  });
});
