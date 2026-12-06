// AI-assisted draft - reviewed by team
// Uses Node's built-in scrypt and timingSafeEqual so passwords are salted and hashed without extra dependencies.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, KEY_LENGTH).toString('hex');
  return `${salt}:${derivedKey}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, originalHex] = parts;
  const originalBuffer = Buffer.from(originalHex, 'hex');
  const derivedBuffer = scryptSync(password, salt, KEY_LENGTH);
  if (originalBuffer.length !== derivedBuffer.length) {
    return false;
  }
  return timingSafeEqual(originalBuffer, derivedBuffer);
}
