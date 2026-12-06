// Auth user types and lightweight error shape shared across auth and admin user management.

import type { Language } from '../i18n';

export type UserRole = 'student' | 'staff' | 'admin';

export interface AuthUser {
  id: string;
  uid: string;
  name: string;
  campus_id: string | null;
  whatsapp_number: string | null;
  email: string;
  role: UserRole;
  preferred_language: Language;
  email_verified: boolean;
}

export interface ApiError extends Error {
  status?: number;
  code: string;
  data?: Record<string, unknown>;
}
