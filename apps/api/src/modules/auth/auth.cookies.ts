import type { CookieOptions, Response } from 'express';
import { CSRF_COOKIE_NAME } from '../../common/csrf.guard';
import { ACCESS_COOKIE_NAME } from '../../common/jwt-auth.guard';
import type { EnvService } from '../../config/env.service';

export const REFRESH_COOKIE_NAME = 'vault_refresh';
export const MFA_CHALLENGE_COOKIE_NAME = 'vault_mfa_challenge';

export function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

export function setCsrfCookie(res: Response, env: EnvService, csrfToken: string): void {
  const options: CookieOptions = {
    httpOnly: false,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/',
  };
  res.cookie(CSRF_COOKIE_NAME, csrfToken, options);
}

export function setAuthCookies(
  res: Response,
  env: EnvService,
  tokens: { accessJwt: string; refreshToken: string; csrfToken?: string },
): void {
  res.cookie(ACCESS_COOKIE_NAME, tokens.accessJwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api',
    maxAge: env.jwtAccessTtlSeconds * 1000,
  });

  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api/v1/auth',
    maxAge: env.jwtRefreshTtlSeconds * 1000,
  });

  if (tokens.csrfToken) {
    setCsrfCookie(res, env, tokens.csrfToken);
  }
}

export function setMfaChallengeCookie(
  res: Response,
  env: EnvService,
  challengeJwt: string,
): void {
  res.cookie(MFA_CHALLENGE_COOKIE_NAME, challengeJwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api/v1/auth/mfa',
    maxAge: 300 * 1000,
  });
}

export function clearMfaChallengeCookie(res: Response, env: EnvService): void {
  res.clearCookie(MFA_CHALLENGE_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api/v1/auth/mfa',
  });
}

export function clearAuthCookies(res: Response, env: EnvService): void {
  res.clearCookie(ACCESS_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api',
  });

  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/api/v1/auth',
  });

  clearMfaChallengeCookie(res, env);
}
