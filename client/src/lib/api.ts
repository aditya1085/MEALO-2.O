// AI-assisted draft - reviewed by team
// Lightweight fetch wrapper that attaches the in-memory Bearer token to API requests.

import type { Language } from '../i18n';

export type UserRole = 'student' | 'staff' | 'admin';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  preferred_language: Language;
}

export interface ApiError extends Error {
  status: number;
  code: string;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof data.error === 'string' ? data.error : 'request_failed') as ApiError;
    error.status = response.status;
    error.code = typeof data.error === 'string' ? data.error : 'request_failed';
    throw error;
  }

  return data as T;
}
