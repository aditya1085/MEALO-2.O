// AI-assisted draft - reviewed by team
// Express routes for signing in (email or campus ID), student signup, email verification, password reset via email, and language preference.

import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { db } from '../../db/database.ts';
import {
  type AuthenticatedRequest,
  type AuthUser,
  type LanguageCode,
  createAuthToken,
  createRequireAuth,
  hashVerificationCode,
  verifyVerificationCodeHash,
} from '../auth.ts';
import {
  isMailerConfigured,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from '../mailer.ts';
import { hashPassword, verifyPassword } from '../password.ts';

interface UserRow extends AuthUser {
  password_hash: string;
  email_verified: number;
}

interface VerificationCodeRow {
  id: number;
  user_id: number;
  purpose: 'verify_email' | 'reset_password';
  code_hash: string;
  expires_at: number;
  attempts: number;
  used_at: number | null;
}

export function findPublicUserById(id: number): AuthUser | undefined {
  return db
    .prepare(
      'SELECT id, name, campus_id, email, role, preferred_language, email_verified FROM users WHERE id = ?'
    )
    .get(id) as AuthUser | undefined;
}

const requireAuth = createRequireAuth(findPublicUserById);
export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;
const CODE_RE = /^\d{6}$/;
const PASSWORD_HAS_LETTER = /[A-Za-z]/;
const PASSWORD_HAS_DIGIT = /\d/;

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CODE_ATTEMPTS = 5;
const EMAIL_COOLDOWN_MS = 45 * 1000; // 45 seconds between verification/reset emails
const IP_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_IP_AUTH_REQUESTS = 25;

const emailCooldownMap = new Map<string, number>();
const ipWindowMap = new Map<string, number[]>();

function isIpRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (ipWindowMap.get(ip) ?? []).filter((ts) => now - ts < IP_WINDOW_MS);
  if (recent.length >= MAX_IP_AUTH_REQUESTS) {
    ipWindowMap.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipWindowMap.set(ip, recent);
  return false;
}

function isEmailOnCooldown(key: string): boolean {
  const lastSent = emailCooldownMap.get(key);
  if (!lastSent) return false;
  return Date.now() - lastSent < EMAIL_COOLDOWN_MS;
}

function markEmailSent(key: string): void {
  emailCooldownMap.set(key, Date.now());
}

function isStrongPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    password.length <= 128 &&
    PASSWORD_HAS_LETTER.test(password) &&
    PASSWORD_HAS_DIGIT.test(password)
  );
}

function toPublicUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    name: row.name,
    campus_id: row.campus_id,
    email: row.email,
    role: row.role,
    preferred_language: row.preferred_language,
    email_verified: row.email_verified,
  };
}

function issueCodeForUser(
  userId: number,
  purpose: 'verify_email' | 'reset_password'
): string {
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashVerificationCode(userId, purpose, code);
  const now = Date.now();
  const expiresAt = now + CODE_TTL_MS;

  const tx = db.transaction(() => {
    db.prepare(
      'UPDATE auth_verification_codes SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL'
    ).run(now, userId, purpose);
    db.prepare(
      'INSERT INTO auth_verification_codes (user_id, purpose, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)'
    ).run(userId, purpose, codeHash, expiresAt, now);
  });
  tx();

  return code;
}

authRouter.get('/status', (_req, res) => {
  res.json({ emailConfigured: isMailerConfigured() });
});

authRouter.post('/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const rawIdentifier =
    typeof req.body?.identifier === 'string'
      ? req.body.identifier.trim()
      : typeof req.body?.email === 'string'
        ? req.body.email.trim()
        : '';
  const passwordRaw = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!rawIdentifier || !passwordRaw) {
    res.status(400).json({ error: 'missing_credentials' });
    return;
  }

  if (rawIdentifier.length > 254 || passwordRaw.length > 128) {
    res.status(400).json({ error: 'invalid_credentials' });
    return;
  }

  let userRow: UserRow | undefined;
  if (rawIdentifier.includes('@')) {
    const emailNorm = rawIdentifier.toLowerCase();
    if (!EMAIL_RE.test(emailNorm)) {
      res.status(400).json({ error: 'invalid_email' });
      return;
    }
    userRow = db
      .prepare(
        'SELECT id, name, campus_id, email, password_hash, role, preferred_language, email_verified FROM users WHERE LOWER(email) = ?'
      )
      .get(emailNorm) as UserRow | undefined;
  } else {
    const campusNorm = rawIdentifier.toUpperCase();
    if (!CAMPUS_ID_RE.test(campusNorm)) {
      res.status(400).json({ error: 'invalid_credentials' });
      return;
    }
    userRow = db
      .prepare(
        'SELECT id, name, campus_id, email, password_hash, role, preferred_language, email_verified FROM users WHERE UPPER(campus_id) = ?'
      )
      .get(campusNorm) as UserRow | undefined;
  }

  if (!userRow || !verifyPassword(passwordRaw, userRow.password_hash)) {
    res.status(401).json({ error: 'invalid_credentials' });
    return;
  }

  if (userRow.email_verified !== 1) {
    res.status(403).json({ error: 'email_not_verified', email: userRow.email });
    return;
  }

  const token = createAuthToken(userRow.id, userRow.role);
  res.json({ token, user: toPublicUser(userRow) });
});

authRouter.post('/signup', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  if (!isMailerConfigured()) {
    res.status(503).json({ error: 'email_delivery_unavailable' });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const campusId =
    typeof req.body?.campus_id === 'string' ? req.body.campus_id.trim().toUpperCase() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const preferredLanguage: LanguageCode =
    req.body?.preferred_language === 'hi' ? 'hi' : 'en';

  if (!name || name.length < 2 || name.length > 80) {
    res.status(400).json({ error: 'invalid_name' });
    return;
  }

  if (!CAMPUS_ID_RE.test(campusId)) {
    res.status(400).json({ error: 'invalid_campus_id' });
    return;
  }

  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  if (!isStrongPassword(password)) {
    res.status(400).json({ error: 'weak_password' });
    return;
  }

  const cooldownKey = `verify:${email}`;
  if (isEmailOnCooldown(cooldownKey)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const existingByEmail = db
    .prepare('SELECT id, email_verified FROM users WHERE LOWER(email) = ?')
    .get(email) as { id: number; email_verified: number } | undefined;

  if (existingByEmail && existingByEmail.email_verified === 1) {
    res.status(409).json({ error: 'email_already_registered' });
    return;
  }

  const existingByCampusId = db
    .prepare('SELECT id, email, email_verified FROM users WHERE UPPER(campus_id) = ?')
    .get(campusId) as { id: number; email: string; email_verified: number } | undefined;

  if (
    existingByCampusId &&
    (!existingByEmail || existingByCampusId.id !== existingByEmail.id)
  ) {
    res.status(409).json({ error: 'campus_id_already_registered' });
    return;
  }

  const passwordHash = hashPassword(password);
  let userId: number;

  if (existingByEmail) {
    db.prepare(
      `UPDATE users
       SET name = ?, campus_id = ?, password_hash = ?, preferred_language = ?, role = 'student', email_verified = 0
       WHERE id = ?`
    ).run(name, campusId, passwordHash, preferredLanguage, existingByEmail.id);
    userId = existingByEmail.id;
  } else {
    const insertResult = db
      .prepare(
        `INSERT INTO users (name, campus_id, email, password_hash, role, preferred_language, email_verified)
         VALUES (?, ?, ?, ?, 'student', ?, 0)`
      )
      .run(name, campusId, email, passwordHash, preferredLanguage);
    userId = Number(insertResult.lastInsertRowid);
  }

  const code = issueCodeForUser(userId, 'verify_email');

  try {
    await sendVerificationEmail({
      to: email,
      name,
      campusId,
      code,
      language: preferredLanguage,
    });
    markEmailSent(cooldownKey);
  } catch (err) {
    console.error('Failed to send signup verification email:', err);
    res.status(502).json({ error: 'email_send_failed' });
    return;
  }

  res.status(201).json({
    ok: true,
    email,
    campus_id: campusId,
    verificationRequired: true,
  });
});

authRouter.post('/verify-email', (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }
  if (!CODE_RE.test(code)) {
    res.status(400).json({ error: 'invalid_verification_code' });
    return;
  }

  const userRow = db
    .prepare(
      'SELECT id, name, campus_id, email, password_hash, role, preferred_language, email_verified FROM users WHERE LOWER(email) = ?'
    )
    .get(email) as UserRow | undefined;

  if (!userRow) {
    res.status(400).json({ error: 'invalid_verification_code' });
    return;
  }

  if (userRow.email_verified === 1) {
    res.status(400).json({ error: 'already_verified' });
    return;
  }

  const codeRow = db
    .prepare(
      `SELECT id, user_id, purpose, code_hash, expires_at, attempts, used_at
       FROM auth_verification_codes
       WHERE user_id = ? AND purpose = 'verify_email' AND used_at IS NULL
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(userRow.id) as VerificationCodeRow | undefined;

  if (!codeRow) {
    res.status(400).json({ error: 'invalid_verification_code' });
    return;
  }

  if (Date.now() > codeRow.expires_at) {
    res.status(400).json({ error: 'code_expired' });
    return;
  }

  if (codeRow.attempts >= MAX_CODE_ATTEMPTS) {
    res.status(429).json({ error: 'too_many_attempts' });
    return;
  }

  if (!verifyVerificationCodeHash(userRow.id, 'verify_email', code, codeRow.code_hash)) {
    db.prepare('UPDATE auth_verification_codes SET attempts = attempts + 1 WHERE id = ?').run(
      codeRow.id
    );
    res.status(400).json({ error: 'invalid_verification_code' });
    return;
  }

  const now = Date.now();
  const verifyTx = db.transaction(() => {
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userRow.id);
    db.prepare(
      "UPDATE auth_verification_codes SET used_at = ? WHERE user_id = ? AND purpose = 'verify_email' AND used_at IS NULL"
    ).run(now, userRow.id);
  });
  verifyTx();

  const updatedUser = findPublicUserById(userRow.id)!;
  const token = createAuthToken(updatedUser.id, updatedUser.role);
  res.json({ token, user: updatedUser });
});

authRouter.post('/resend-verification', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  if (!isMailerConfigured()) {
    res.status(503).json({ error: 'email_delivery_unavailable' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  const cooldownKey = `verify:${email}`;
  if (isEmailOnCooldown(cooldownKey)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const userRow = db
    .prepare(
      'SELECT id, name, campus_id, email, preferred_language, email_verified FROM users WHERE LOWER(email) = ?'
    )
    .get(email) as
    | {
        id: number;
        name: string;
        campus_id: string | null;
        email: string;
        preferred_language: LanguageCode;
        email_verified: number;
      }
    | undefined;

  if (!userRow) {
    markEmailSent(cooldownKey);
    res.json({ ok: true });
    return;
  }

  if (userRow.email_verified === 1) {
    res.status(400).json({ error: 'already_verified' });
    return;
  }

  const code = issueCodeForUser(userRow.id, 'verify_email');
  try {
    await sendVerificationEmail({
      to: userRow.email,
      name: userRow.name,
      campusId: userRow.campus_id ?? 'STUDENT',
      code,
      language: userRow.preferred_language,
    });
    markEmailSent(cooldownKey);
  } catch (err) {
    console.error('Failed to resend verification email:', err);
    res.status(502).json({ error: 'email_send_failed' });
    return;
  }

  res.json({ ok: true });
});

authRouter.post('/forgot-password', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  if (!isMailerConfigured()) {
    res.status(503).json({ error: 'email_delivery_unavailable' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const requestedLanguage: LanguageCode | undefined =
    req.body?.language === 'hi' ? 'hi' : req.body?.language === 'en' ? 'en' : undefined;

  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  const cooldownKey = `reset:${email}`;
  if (isEmailOnCooldown(cooldownKey)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const userRow = db
    .prepare(
      'SELECT id, name, email, preferred_language, email_verified FROM users WHERE LOWER(email) = ?'
    )
    .get(email) as
    | {
        id: number;
        name: string;
        email: string;
        preferred_language: LanguageCode;
        email_verified: number;
      }
    | undefined;

  if (!userRow || userRow.email_verified !== 1) {
    // Return ok: true without leaking whether an account exists for this email.
    markEmailSent(cooldownKey);
    res.json({ ok: true });
    return;
  }

  const code = issueCodeForUser(userRow.id, 'reset_password');
  try {
    await sendPasswordResetEmail({
      to: userRow.email,
      name: userRow.name,
      code,
      language: requestedLanguage ?? userRow.preferred_language,
    });
    markEmailSent(cooldownKey);
  } catch (err) {
    console.error('Failed to send password reset email:', err);
    res.status(502).json({ error: 'email_send_failed' });
    return;
  }

  res.json({ ok: true });
});

authRouter.post('/reset-password', (req, res) => {
  const ip = req.ip || 'unknown';
  if (isIpRateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  if (!CODE_RE.test(code)) {
    res.status(400).json({ error: 'invalid_reset_code' });
    return;
  }

  if (!isStrongPassword(newPassword)) {
    res.status(400).json({ error: 'weak_password' });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email_verified FROM users WHERE LOWER(email) = ?')
    .get(email) as { id: number; email_verified: number } | undefined;

  if (!userRow || userRow.email_verified !== 1) {
    res.status(400).json({ error: 'invalid_reset_code' });
    return;
  }

  const codeRow = db
    .prepare(
      `SELECT id, user_id, purpose, code_hash, expires_at, attempts, used_at
       FROM auth_verification_codes
       WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(userRow.id) as VerificationCodeRow | undefined;

  if (!codeRow) {
    res.status(400).json({ error: 'invalid_reset_code' });
    return;
  }

  if (Date.now() > codeRow.expires_at) {
    res.status(400).json({ error: 'code_expired' });
    return;
  }

  if (codeRow.attempts >= MAX_CODE_ATTEMPTS) {
    res.status(429).json({ error: 'too_many_attempts' });
    return;
  }

  if (!verifyVerificationCodeHash(userRow.id, 'reset_password', code, codeRow.code_hash)) {
    db.prepare('UPDATE auth_verification_codes SET attempts = attempts + 1 WHERE id = ?').run(
      codeRow.id
    );
    res.status(400).json({ error: 'invalid_reset_code' });
    return;
  }

  const now = Date.now();
  const nextHash = hashPassword(newPassword);
  const resetTx = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userRow.id);
    db.prepare(
      "UPDATE auth_verification_codes SET used_at = ? WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL"
    ).run(now, userRow.id);
  });
  resetTx();

  res.json({ ok: true });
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
  db.prepare('UPDATE users SET preferred_language = ? WHERE id = ?').run(
    language as LanguageCode,
    userId
  );

  const updatedUser = findPublicUserById(userId);
  res.json({ user: updatedUser });
});
