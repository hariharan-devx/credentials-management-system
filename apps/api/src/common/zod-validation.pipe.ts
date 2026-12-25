import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';
import { z, type ZodSchema } from 'zod';
import type { ApiErrorEnvelope } from '@vault/shared';

export class ZodValidationException extends BadRequestException {
  readonly details: NonNullable<ApiErrorEnvelope['error']['details']>;

  constructor(details: NonNullable<ApiErrorEnvelope['error']['details']>) {
    super({
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details,
    });
    this.details = details;
  }
}

export function formatZodIssues(
  issues: z.ZodIssue[],
): NonNullable<ApiErrorEnvelope['error']['details']> {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }));
}

@Injectable()
export class ZodValidationPipe<TOutput> implements PipeTransform<unknown, TOutput> {
  constructor(private readonly schema: ZodSchema<TOutput>) {}

  transform(value: unknown): TOutput {
    const normalized = value === undefined ? {} : value;
    const result = this.schema.safeParse(normalized);
    if (!result.success) {
      throw new ZodValidationException(formatZodIssues(result.error.issues));
    }
    return result.data;
  }
}

const UuidSchema = z.string().uuid('Invalid UUID format');

@Injectable()
export class UuidValidationPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const result = UuidSchema.safeParse(value);
    if (!result.success) {
      throw new ZodValidationException([{ path: 'id', message: 'Invalid UUID format' }]);
    }
    return result.data;
  }
}
