import { ConsoleLogger, Injectable } from '@nestjs/common';
import { redactSensitiveData, redactString } from './redaction';

@Injectable()
export class RedactingLogger extends ConsoleLogger {
  override log(message: unknown, ...optionalParams: unknown[]): void {
    super.log(this.sanitize(message), ...this.sanitizeParams(optionalParams));
  }

  override error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(this.sanitize(message), ...this.sanitizeParams(optionalParams));
  }

  override warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(this.sanitize(message), ...this.sanitizeParams(optionalParams));
  }

  override debug(message: unknown, ...optionalParams: unknown[]): void {
    super.debug(this.sanitize(message), ...this.sanitizeParams(optionalParams));
  }

  override verbose(message: unknown, ...optionalParams: unknown[]): void {
    super.verbose(this.sanitize(message), ...this.sanitizeParams(optionalParams));
  }

  private sanitize(value: unknown): unknown {
    if (typeof value === 'string') {
      return redactString(value);
    }
    return redactSensitiveData(value);
  }

  private sanitizeParams(params: unknown[]): unknown[] {
    return params.map((param) => this.sanitize(param));
  }
}
