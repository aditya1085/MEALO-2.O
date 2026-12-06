// AI-assisted draft - reviewed by team
// Express routes for signing in, reading the current user profile, and saving preferred language.

import { Router } from 'express';
import { db } from '../../db/database.ts';
import {
  type AuthenticatedRequest,
  type AuthUser,
  type LanguageCode,
  createAuthToken,
  createRequireAuth,
} from '../auth.ts';
import { verifyPassword } from '../password.ts';

interface UserRow extends AuthUser {
  password_hash: string;
}

export function findPublicUserById(id: number): AuthUser | undefined {
  return db
    .prepare('SELECT id, name, email, role, preferred_language FROM users WHERE id = ?')
    .get(id) as AuthUser | undefined;
}

const requireAuth = createRequireAuth(findPublicUserById);
export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

authRouter.post('/login', (req, res) => {
  const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const passwordRaw = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!emailRaw || !passwordRaw) {
    res.status(400).json({ error: 'missing_credentials' });
    return;
  }

  if (!EMAIL_RE.test(emailRaw) || emailRaw.length > 254 || passwordRaw.length > 128) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  const userRow = db
    .prepare('SELECT id, name, email, password_hash, role, preferred_language FROM users WHERE LOWER(email) = ?')
    .get(emailRaw) as UserRow | undefined;

  if (!userRow || !verifyPassword(passwordRaw, userRow.password_hash)) {
    res.status(401).json({ error: 'invalid_credentials' });
    return;
  }

  const token = createAuthToken(userRow.id, userRow.role);
  const publicUser: AuthUser = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    preferred_language: userRow.preferred_language,
  };

  res.json({ token, user: publicUser });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

authRouter.patch('/language', requireAuth, (req: AuthenticatedRequest, res) => {
  const language = req.body?.language;
  if (language !== 'en' && language !== 'hi') {
    res.status(400).json({ error: 'invalid_language' });
    return;
  }

  const userId = req.user!.id;
  db.prepare('UPDATE users SET preferred_language = ? WHERE id = ?').run(language as LanguageCode, userId);

  const updatedUser = findPublicUserById(userId);
  res.json({ user: updatedUser });
});
