import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  LoginRequestSchema,
  MfaActivateRequestSchema,
  MfaDisableRequestSchema,
  MfaEnrollRequestSchema,
  MfaLoginVerifyRequestSchema,
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  RegisterRequestSchema,
  type LoginRequest,
  type MfaActivateRequest,
  type MfaDisableRequest,
  type MfaEnrollRequest,
  type MfaLoginVerifyRequest,
  type PasswordResetConfirm,
  type PasswordResetRequest,
  type RegisterRequest,
} from '@vault/shared';
import {
  CurrentUser,
  Public,
  type AuthenticatedUser,
} from '../../common/decorators';
import { ACCESS_COOKIE_NAME } from '../../common/jwt-auth.guard';
import { extractRequestMetadata } from '../../common/request-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { EnvService } from '../../config/env.service';
import {
  clearAuthCookies,
  clearMfaChallengeCookie,
  MFA_CHALLENGE_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  setCsrfCookie,
  setMfaChallengeCookie,
  setNoStoreHeaders,
} from './auth.cookies';
import { AuthService } from './auth.service';

const EmptyObjectSchema = z.object({}).strict();

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(EnvService) private readonly env: EnvService,
  ) {}

  @Public()
  @Get('csrf')
  getCsrf(@Res({ passthrough: true }) res: Response): { csrfToken: string } {
    const csrfToken = this.authService.generateCsrfToken();
    setNoStoreHeaders(res);
    setCsrfCookie(res, this.env, csrfToken);
    return { csrfToken };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body(new ZodValidationPipe(RegisterRequestSchema)) body: RegisterRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const session = await this.authService.register(body, extractRequestMetadata(req));
    setAuthCookies(res, this.env, session);
    return { user: session.user };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const result = await this.authService.login(body, extractRequestMetadata(req));
    if (result.mfaRequired) {
      setMfaChallengeCookie(res, this.env, result.mfaChallengeJwt);
      return { mfaRequired: true };
    }

    setAuthCookies(res, this.env, result);
    return { mfaRequired: false, user: result.user };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 5 * 60_000 } })
  @Post('mfa/login-verify')
  @HttpCode(HttpStatus.OK)
  async mfaLoginVerify(
    @Body(new ZodValidationPipe(MfaLoginVerifyRequestSchema)) body: MfaLoginVerifyRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const challengeCookie = req.cookies?.[MFA_CHALLENGE_COOKIE_NAME] as string | undefined;
    const session = await this.authService.verifyMfaLogin(
      challengeCookie,
      body,
      extractRequestMetadata(req),
    );
    clearMfaChallengeCookie(res, this.env);
    setAuthCookies(res, this.env, session);
    return { user: session.user };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body(new ZodValidationPipe(EmptyObjectSchema)) _body: Record<string, never>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    try {
      const rotated = await this.authService.refresh(
        rawRefresh,
        extractRequestMetadata(req),
      );
      setAuthCookies(res, this.env, rotated);
      return { ok: true };
    } catch (error) {
      clearAuthCookies(res, this.env);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Body(new ZodValidationPipe(EmptyObjectSchema)) _body: Record<string, never>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const rawAccess = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
    await this.authService.logout(rawRefresh, rawAccess, extractRequestMetadata(req));
    clearAuthCookies(res, this.env);
    return { ok: true };
  }

  @Get('me')
  async me(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    const profile = await this.authService.getMe(user.id);
    return { user: profile };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestPasswordReset(
    @Body(new ZodValidationPipe(PasswordResetRequestSchema)) body: PasswordResetRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    await this.authService.requestPasswordReset(body, extractRequestMetadata(req));
    return {
      message: 'If an account exists, password reset instructions have been issued.',
    };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmPasswordReset(
    @Body(new ZodValidationPipe(PasswordResetConfirmSchema)) body: PasswordResetConfirm,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    await this.authService.confirmPasswordReset(body, extractRequestMetadata(req));
    clearAuthCookies(res, this.env);
    return { ok: true };
  }

  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('mfa/enroll')
  @HttpCode(HttpStatus.OK)
  async enrollMfa(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(MfaEnrollRequestSchema)) body: MfaEnrollRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    return this.authService.enrollMfa(user.id, body);
  }

  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('mfa/activate')
  @HttpCode(HttpStatus.OK)
  async activateMfa(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(MfaActivateRequestSchema)) body: MfaActivateRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    return this.authService.activateMfa(user.id, body, extractRequestMetadata(req));
  }

  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  async disableMfa(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(MfaDisableRequestSchema)) body: MfaDisableRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    return this.authService.disableMfa(user.id, body, extractRequestMetadata(req));
  }
}
