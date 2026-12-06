// AI-assisted draft - reviewed by team
// Handles signed bearer tokens and Express middleware to enforce authentication and user roles on the server.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type UserRole = 'student' | 'staff' | 'admin';
export type LanguageCode = 'en' | 'hi';

export interface AuthUser {
  id: number;
  name: string;
  campus_id: string | null;
  email: string;
  role: UserRole;
  preferred_language: LanguageCode;
  email_verified?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

interface TokenPayload {
  sub: number;
  role: UserRole;
  exp: number;
}

// Fall back to an in-memory random secret in development so no secret is hardcoded in source.
const SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

function signSegment(encodedPayload: string): string {
  return createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest('base64url');
}

export function hashVerificationCode(
  userId: number,
  purpose: 'verify_email' | 'reset_password',
  code: string
): string {
  return createHmac('sha256', SESSION_SECRET)
    .update(`${purpose}:${userId}:${code}`)
    .digest('hex');
}

export function verifyVerificationCodeHash(
  userId: number,
  purpose: 'verify_email' | 'reset_password',
  code: string,
  storedHash: string
): boolean {
  const candidate = hashVerificationCode(userId, purpose, code);
  const candidateBuf = Buffer.from(candidate, 'utf-8');
  const storedBuf = Buffer.from(storedHash, 'utf-8');
  return candidateBuf.length === storedBuf.length && timingSafeEqual(candidateBuf, storedBuf);
}

export function createAuthToken(userId: number, role: UserRole): string {
  const payload: TokenPayload = {
    sub: userId,
    role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = signSegment(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, signature] = parts;
  const expectedSignature = signSegment(encodedPayload);

  const sigBuffer = Buffer.from(signature, 'utf-8');
  const expectedBuffer = Buffer.from(expectedSignature, 'utf-8');
  if (sigBuffer.length !== expectedBuffer.length || !timingSafeEqual(sigBuffer, expectedBuffer)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as TokenPayload;
    if (typeof parsed.sub !== 'number' || !parsed.role || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createRequireAuth(findUserById: (id: number) => AuthUser | undefined) {
  return function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    const payload = verifyAuthToken(token);
    if (!payload) {
      res.status(401).json({ error: 'invalid_token' });
      return;
    }

    const user = findUserById(payload.sub);
    if (!user) {
      res.status(401).json({ error: 'user_not_found' });
      return;
    }

    req.user = user;
    next();
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return function roleGuard(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    if (!req.user) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'forbidden_role' });
      return;
    }
    next();
  };
}
