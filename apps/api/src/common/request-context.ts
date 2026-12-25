import type { Request } from 'express';

export interface RequestMetadata {
  ipAddress: string | null;
  userAgent: string | null;
}

export function extractRequestMetadata(req: Request): RequestMetadata {
  const rawIp = req.ip || req.socket?.remoteAddress || null;
  const rawUa = req.get('user-agent') || null;
  return {
    ipAddress: rawIp ? rawIp.slice(0, 64) : null,
    userAgent: rawUa ? rawUa.slice(0, 256) : null,
  };
}
