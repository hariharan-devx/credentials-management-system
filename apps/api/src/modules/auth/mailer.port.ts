import { Inject, Injectable } from '@nestjs/common';
import { RedactingLogger } from '../../common/redacting-logger';

export const MAILER_PORT = Symbol('MAILER_PORT');
const MAX_DEV_OUTBOX_SIZE = 100;

export interface PasswordResetEmail {
  to: string;
  resetToken: string;
  expiresAt: Date;
}

export interface MailerPort {
  sendPasswordResetEmail(email: PasswordResetEmail): Promise<void>;
}

@Injectable()
export class DevInMemoryMailer implements MailerPort {
  readonly outbox: PasswordResetEmail[] = [];

  constructor(@Inject(RedactingLogger) private readonly logger: RedactingLogger) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'DevInMemoryMailer cannot be used in production; configure a real MailerPort adapter.',
      );
    }
  }

  async sendPasswordResetEmail(email: PasswordResetEmail): Promise<void> {
    if (this.outbox.length >= MAX_DEV_OUTBOX_SIZE) {
      this.outbox.shift();
    }
    this.outbox.push(email);
    this.logger.log(
      {
        event: 'PASSWORD_RESET_EMAIL_DISPATCHED',
        to: email.to,
        expiresAt: email.expiresAt.toISOString(),
      },
      DevInMemoryMailer.name,
    );
  }

  clear(): void {
    this.outbox.length = 0;
  }

  getLatestForEmail(email: string): PasswordResetEmail | undefined {
    const normalized = email.trim().toLowerCase();
    for (let i = this.outbox.length - 1; i >= 0; i--) {
      const entry = this.outbox[i];
      if (entry && entry.to === normalized) {
        return entry;
      }
    }
    return undefined;
  }
}
