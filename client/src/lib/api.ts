// Auth user types and lightweight error shape shared across auth and admin user management.

import type { Language } from '../i18n';

export type UserRole = 'student' | 'staff' | 'admin' | 'waste_collector';

export type StaffVerificationStatus = 'pending' | 'verified' | 'rejected';

export interface AuthUser {
  id: string;
  uid: string;
  name: string;
  campus_id: string | null;
  whatsapp_number?: string | null;
  email: string;
  role: UserRole;
  preferred_language: Language;
  email_verified: boolean;
  staff_verified?: boolean;
  verification_status?: StaffVerificationStatus;
  verified_by?: string | null;
}

export interface ApiError extends Error {
  status?: number;
  code: string;
  data?: Record<string, unknown>;
}
