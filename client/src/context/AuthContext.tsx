// AI-assisted draft - reviewed by team
// Holds the signed-in user and Bearer token strictly in React memory (never localStorage).

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { apiRequest, type AuthUser } from '../lib/api';
import { useLanguage } from './LanguageContext';
import type { Language } from '../i18n';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => void;
  changeLanguage: (lang: Language) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const { language, setLanguage, hasExplicitChoice } = useLanguage();

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const result = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });

      setToken(result.token);
      setUser(result.user);

      // Keep the language the user already toggled on login, otherwise apply their DB preference.
      if (hasExplicitChoice && language !== result.user.preferred_language) {
        apiRequest<{ user: AuthUser }>('/api/auth/language', {
          method: 'PATCH',
          body: { language },
          token: result.token,
        })
          .then((updated) => setUser(updated.user))
          .catch(() => {
            // Non-blocking sync; local UI language remains active.
          });
      } else {
        setLanguage(result.user.preferred_language, false);
      }

      return result.user;
    },
    [hasExplicitChoice, language, setLanguage]
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const changeLanguage = useCallback(
    async (nextLang: Language) => {
      setLanguage(nextLang, true);
      if (token) {
        try {
          const updated = await apiRequest<{ user: AuthUser }>('/api/auth/language', {
            method: 'PATCH',
            body: { language: nextLang },
            token,
          });
          setUser(updated.user);
        } catch {
          // Keep the local language switch responsive even if offline.
        }
      }
    },
    [setLanguage, token]
  );

  return (
    <AuthContext.Provider value={{ user, token, login, logout, changeLanguage }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
