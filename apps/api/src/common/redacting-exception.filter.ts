import {
  Catch,
  HttpException,
  HttpStatus,
  Inject,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { ApiErrorCode, ApiErrorEnvelope } from '@vault/shared';
import { EnvService } from '../config/env.service';
import { RedactingLogger } from './redacting-logger';
import { redactSensitiveData, redactString } from './redaction';
import { ZodValidationException } from './zod-validation.pipe';

const STATUS_TO_CODE: Record<number, ApiErrorCode> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

function resolveRequestId(req: Request): string {
  const header = req.header('x-request-id');
  if (header && /^[A-Za-z0-9._-]{1,64}$/.test(header)) {
    return header;
  }
  return randomUUID();
}

@Catch()
export class RedactingExceptionFilter implements ExceptionFilter {
  constructor(
    @Inject(RedactingLogger) private readonly logger: RedactingLogger,
    @Inject(EnvService) private readonly env: EnvService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = resolveRequestId(req);

    res.setHeader('X-Request-Id', requestId);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ApiErrorCode = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: ApiErrorEnvelope['error']['details'];

    if (exception instanceof ZodValidationException) {
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_ERROR';
      message = 'Validation failed';
      details = exception.details.map((detail) => ({
        path: redactString(detail.path),
        message: redactString(detail.message),
      }));
    } else if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      code = 'RATE_LIMITED';
      message = 'Too many requests, please try again later';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR');

      const response = exception.getResponse();
      if (typeof response === 'string') {
        message = redactString(response);
      } else if (typeof response === 'object' && response !== null) {
        const body = redactSensitiveData(response) as Record<string, unknown>;
        if (typeof body.message === 'string') {
          message = body.message;
        } else if (Array.isArray(body.message) && body.message.length > 0) {
          message = String(body.message[0]);
        } else {
          message = redactString(exception.message);
        }
        if (Array.isArray(body.details)) {
          details = body.details as ApiErrorEnvelope['error']['details'];
        }
      }
    }

    if (status >= 500) {
      const logPayload = {
        requestId,
        method: req.method,
        path: req.originalUrl,
        status,
        error:
          exception instanceof Error
            ? {
                name: exception.name,
                message: redactString(exception.message),
                ...(this.env.isProduction ? {} : { stack: exception.stack }),
              }
            : redactSensitiveData(exception),
      };
      this.logger.error(logPayload, RedactingExceptionFilter.name);
      message = 'Internal server error';
      details = undefined;
    } else {
      this.logger.warn(
        {
          requestId,
          method: req.method,
          path: req.originalUrl,
          status,
          code,
          message,
        },
        RedactingExceptionFilter.name,
      );
    }

    const envelope: ApiErrorEnvelope = {
      error: {
        code,
        message,
        ...(details && details.length > 0 ? { details } : {}),
        requestId,
      },
    };

    res.status(status).json(envelope);
  }
}
