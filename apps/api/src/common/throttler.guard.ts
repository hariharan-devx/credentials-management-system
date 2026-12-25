import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { RequestWithUser } from './decorators';

@Injectable()
export class VaultThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as unknown as RequestWithUser;
    const ip = request.ip || request.socket?.remoteAddress || 'unknown';

    if (request.user?.id) {
      return `user:${request.user.id}`;
    }

    if (request.path.endsWith('/auth/login') && request.body && typeof request.body === 'object') {
      const email = (request.body as Record<string, unknown>).email;
      if (typeof email === 'string' && email.trim().length > 0) {
        return `ip-email:${ip}:${email.trim().toLowerCase()}`;
      }
    }

    return `ip:${ip}`;
  }
}
