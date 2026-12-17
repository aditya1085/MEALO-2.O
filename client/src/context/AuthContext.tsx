// Firebase Authentication context synchronizing verified users with Firestore /users/{uid} profiles and in-memory Google OAuth token caching.

import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Language } from '../i18n';
import type { AuthUser } from '../lib/api';
import {
  auth,
  createWorkspaceHintProvider,
  googleDriveProvider,
  googleProvider,
  workspaceAuth,
} from '../lib/firebase';
import { ensureUserProfile, normalizeAccountPhoneInput, updateOwnProfile } from '../lib/firestoreApi';
import { registerCollectorSelfProfile } from '../lib/wasteClient';
import { useLanguage } from './LanguageContext';

interface SignupDefaults {
  email?: string;
  name: string;
  campusId: string;
  preferredLanguage: Language;
  role?: 'student' | 'staff' | 'waste_collector';
  phone?: string;
  zone?: string;
}

const PENDING_SIGNUP_STORAGE_KEY = 'mealo_pending_signup_v1';

function readPendingSignupForEmail(email: string): SignupDefaults | undefined {
  if (!email) return undefined;
  try {
    const raw = window.sessionStorage.getItem(PENDING_SIGNUP_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as SignupDefaults;
    if (parsed.email && parsed.email.toLowerCase() === email.toLowerCase()) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors in restricted iframes.
  }
  return undefined;
}

function savePendingSignup(defaults: SignupDefaults): void {
  try {
    window.sessionStorage.setItem(PENDING_SIGNUP_STORAGE_KEY, JSON.stringify(defaults));
  } catch {
    // Ignore storage write errors in restricted iframes.
  }
}

function clearPendingSignup(): void {
  try {
    window.sessionStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
  } catch {
    // Ignore storage clear errors.
  }
}

// Keep Google Workspace OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedGoogleAccessToken: string | null = null;
let cachedGoogleTokenExpiresAt = 0;

interface AuthContextValue {
  user: AuthUser | null;
  authReady: boolean;
  pendingVerificationEmail: string | null;
  loginWithGoogle: (options?: {
    role?: 'student' | 'staff' | 'waste_collector';
    campusId?: string;
    phone?: string;
    zone?: string;
    requestWorkspace?: boolean;
  }) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (params: {
    name: string;
    campusId?: string;
    email: string;
    password: string;
    preferredLanguage: Language;
    role?: 'student' | 'staff' | 'waste_collector';
    phone?: string;
    zone?: string;
  }) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  refreshProfile: () => Promise<AuthUser | null>;
  sendPasswordReset: (email: string) => Promise<void>;
  updateCampusId: (campusId: string) => Promise<void>;
  updateContactDetails: (updates: {
    name?: string;
    campusId?: string;
    whatsappNumber?: string;
    preferredLanguage?: Language;
  }) => Promise<void>;
  getIdToken: () => Promise<string | null>;
  hasWorkspaceToken: boolean;
  authorizeGooglePicker: (forceRefresh?: boolean) => Promise<string>;
  authorizeGoogleWorkspace: (forceRefresh?: boolean) => Promise<string>;
  clearGoogleAccessToken: () => void;
  logout: () => Promise<void>;
  changeLanguage: (lang: Language) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hasWorkspaceToken, setHasWorkspaceToken] = useState(false);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const { language, setLanguage, hasExplicitChoice } = useLanguage();

  const pendingDefaultsRef = useRef<SignupDefaults | undefined>(undefined);
  const languageRef = useRef(language);
  const hasExplicitChoiceRef = useRef(hasExplicitChoice);
  const workspaceAuthPromiseRef = useRef<Promise<string> | null>(null);

  useEffect(() => {
    languageRef.current = language;
    hasExplicitChoiceRef.current = hasExplicitChoice;
  }, [language, hasExplicitChoice]);

  const syncVerifiedUser = useCallback(
    async (firebaseUser: User) => {
      const normalizedEmail = (firebaseUser.email || '').trim().toLowerCase();
      const storedDefaults = readPendingSignupForEmail(normalizedEmail);
      const effectiveDefaults = pendingDefaultsRef.current ?? storedDefaults;

      const profile = await ensureUserProfile(firebaseUser, effectiveDefaults);
      pendingDefaultsRef.current = undefined;
      clearPendingSignup();
      setPendingVerificationEmail(null);
      setUser(profile);

      if (profile.role === 'waste_collector') {
        firebaseUser
          .getIdToken()
          .then((token) =>
            registerCollectorSelfProfile(token, {
              name: profile.name,
              phone: effectiveDefaults?.phone || '',
              zone: effectiveDefaults?.zone || '',
              mode: 'sync',
            })
          )
          .catch(() => {
            // CollectorHome also performs fallback registration if needed.
          });
      }

      if (hasExplicitChoiceRef.current && languageRef.current !== profile.preferred_language) {
        updateOwnProfile(profile.uid, { preferred_language: languageRef.current })
          .then(() => {
            setUser((prev) => (prev ? { ...prev, preferred_language: languageRef.current } : prev));
          })
          .catch(() => {
            // Non-blocking sync; local UI language remains active.
          });
      } else {
        setLanguage(profile.preferred_language, false);
      }
    },
    [setLanguage]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!firebaseUser) {
        cachedGoogleAccessToken = null;
        cachedGoogleTokenExpiresAt = 0;
        setHasWorkspaceToken(false);
        setUser(null);
        setPendingVerificationEmail(null);
        setAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        cachedGoogleAccessToken = null;
        cachedGoogleTokenExpiresAt = 0;
        setHasWorkspaceToken(false);
        setUser(null);
        setPendingVerificationEmail(firebaseUser.email ?? '');
        setAuthReady(true);
        return;
      }

      void syncVerifiedUser(firebaseUser)
        .catch((err) => {
          console.error('Failed to sync user profile:', err);
          setUser(null);
        })
        .finally(() => {
          setAuthReady(true);
        });
    });

    return unsubscribe;
  }, [syncVerifiedUser]);

  const loginWithGoogle = useCallback(
    async (options?: {
      role?: 'student' | 'staff' | 'waste_collector';
      campusId?: string;
      phone?: string;
      zone?: string;
      requestWorkspace?: boolean;
    }) => {
      if (options?.role === 'waste_collector') {
        pendingDefaultsRef.current = {
          name: '',
          campusId: '',
          preferredLanguage: languageRef.current,
          role: 'waste_collector',
          phone: (options.phone || '').trim().slice(0, 24),
          zone: (options.zone || '').trim().slice(0, 80),
        };
      } else if (options?.role === 'staff') {
        pendingDefaultsRef.current = {
          name: '',
          campusId: (options.campusId || '').trim().toUpperCase(),
          preferredLanguage: languageRef.current,
          role: 'staff',
        };
      } else {
        pendingDefaultsRef.current = undefined;
      }

      try {
        const provider = options?.requestWorkspace ? googleDriveProvider : googleProvider;
        const result = await signInWithPopup(auth, provider);
        if (options?.requestWorkspace) {
          const credential = GoogleAuthProvider.credentialFromResult(result);
          if (credential?.accessToken) {
            cachedGoogleAccessToken = credential.accessToken;
            cachedGoogleTokenExpiresAt = Date.now() + 50 * 60 * 1000;
            setHasWorkspaceToken(true);
          }
        }
      } catch (err) {
        pendingDefaultsRef.current = undefined;
        throw err;
      }
    },
    []
  );

  const authorizeGoogleWorkspace = useCallback(async (forceRefresh = false): Promise<string> => {
    if (!forceRefresh && cachedGoogleAccessToken && Date.now() < cachedGoogleTokenExpiresAt) {
      return cachedGoogleAccessToken;
    }

    if (workspaceAuthPromiseRef.current) {
      return workspaceAuthPromiseRef.current;
    }

    const currentUser = auth.currentUser;
    const hasGoogleProvider =
      currentUser?.providerData.some((p) => p.providerId === 'google.com') ?? false;

    const provider = forceRefresh
      ? googleDriveProvider
      : createWorkspaceHintProvider(currentUser?.email);

    const runPopup = async (): Promise<string> => {
      try {
        const result =
          currentUser && !hasGoogleProvider
            ? await linkWithPopup(currentUser, provider)
            : await signInWithPopup(workspaceAuth, provider);

        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (!credential?.accessToken) {
          throw Object.assign(new Error('missing_google_access_token'), {
            code: 'missing_google_access_token',
          });
        }
        cachedGoogleAccessToken = credential.accessToken;
        cachedGoogleTokenExpiresAt = Date.now() + 50 * 60 * 1000;
        setHasWorkspaceToken(true);
        return credential.accessToken;
      } catch (err) {
        const code =
          typeof (err as { code?: unknown })?.code === 'string'
            ? (err as { code: string }).code
            : err instanceof Error
              ? err.message
              : 'unknown';
        console.error('Google Workspace OAuth error:', code, err);
        throw err;
      }
    };

    const promise = runPopup().finally(() => {
      workspaceAuthPromiseRef.current = null;
    });
    workspaceAuthPromiseRef.current = promise;
    return promise;
  }, []);

  const clearGoogleAccessToken = useCallback(() => {
    cachedGoogleAccessToken = null;
    cachedGoogleTokenExpiresAt = 0;
    setHasWorkspaceToken(false);
    void signOut(workspaceAuth).catch(() => {});
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    if (!cred.user.emailVerified) {
      setPendingVerificationEmail(cred.user.email ?? email.trim().toLowerCase());
      throw Object.assign(new Error('email_not_verified'), { code: 'auth/email-not-verified' });
    }
  }, []);

  const signupWithEmail = useCallback(
    async (params: {
      name: string;
      campusId?: string;
      email: string;
      password: string;
      preferredLanguage: Language;
      role?: 'student' | 'staff' | 'waste_collector';
      phone?: string;
      zone?: string;
    }) => {
      const trimmedName = params.name.trim();
      const normalizedCampus = (params.campusId || '').trim().toUpperCase();
      const normalizedEmail = params.email.trim().toLowerCase();
      const resolvedRole: 'student' | 'staff' | 'waste_collector' =
        params.role === 'staff'
          ? 'staff'
          : params.role === 'waste_collector'
            ? 'waste_collector'
            : 'student';
      const defaults: SignupDefaults = {
        email: normalizedEmail,
        name: trimmedName,
        campusId: normalizedCampus,
        preferredLanguage: params.preferredLanguage,
        role: resolvedRole,
        phone: (params.phone || '').trim().slice(0, 24),
        zone: (params.zone || '').trim().slice(0, 80),
      };

      pendingDefaultsRef.current = defaults;
      savePendingSignup(defaults);

      try {
        const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, params.password);
        await updateProfile(cred.user, { displayName: trimmedName });
        await sendEmailVerification(cred.user);
        setPendingVerificationEmail(normalizedEmail);
      } catch (err) {
        pendingDefaultsRef.current = undefined;
        clearPendingSignup();
        throw err;
      }
    },
    []
  );

  const resendVerification = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    await sendEmailVerification(current);
  }, []);

  const refreshVerification = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    if (!current.emailVerified) {
      return false;
    }
    // Force token refresh so Firestore rules immediately see email_verified: true.
    await current.getIdToken(true);
    await syncVerifiedUser(current);
    return true;
  }, [syncVerifiedUser]);

  const refreshProfile = useCallback(async (): Promise<AuthUser | null> => {
    const current = auth.currentUser;
    if (!current || !current.emailVerified) return null;
    await current.getIdToken(true);
    const updated = await ensureUserProfile(current);
    setUser(updated);
    return updated;
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  }, []);

  const updateCampusId = useCallback(
    async (campusId: string) => {
      if (!user) return;
      const normalized = campusId.trim().toUpperCase();
      await updateOwnProfile(user.uid, { campus_id: normalized });
      setUser((prev) => (prev ? { ...prev, campus_id: normalized } : prev));
    },
    [user]
  );

  const updateContactDetails = useCallback(
    async (updates: {
      name?: string;
      campusId?: string;
      whatsappNumber?: string;
      preferredLanguage?: Language;
    }) => {
      if (!user) return;
      const payload: {
        name?: string;
        campus_id?: string;
        whatsapp_number?: string;
        preferred_language?: Language;
      } = {};
      if (typeof updates.name === 'string') {
        const trimmed = updates.name.trim().slice(0, 80);
        if (trimmed.length >= 2) {
          payload.name = trimmed;
        }
      }
      if (typeof updates.campusId === 'string' && user.role !== 'staff') {
        payload.campus_id = updates.campusId.trim().toUpperCase();
      }
      if (typeof updates.whatsappNumber === 'string') {
        const normalizedPhone = normalizeAccountPhoneInput(updates.whatsappNumber);
        if (normalizedPhone === null) {
          throw new Error('invalid_phone_number');
        }
        payload.whatsapp_number = normalizedPhone;
      }
      if (updates.preferredLanguage === 'en' || updates.preferredLanguage === 'hi') {
        payload.preferred_language = updates.preferredLanguage;
      }

      await updateOwnProfile(user.uid, payload);

      if (payload.name && auth.currentUser) {
        void updateProfile(auth.currentUser, { displayName: payload.name }).catch(() => {});
      }
      if (payload.preferred_language) {
        setLanguage(payload.preferred_language, true);
      }

      setUser((prev) =>
        prev
          ? {
              ...prev,
              ...(payload.name !== undefined ? { name: payload.name } : {}),
              ...(payload.campus_id !== undefined ? { campus_id: payload.campus_id || null } : {}),
              ...(payload.whatsapp_number !== undefined
                ? { whatsapp_number: payload.whatsapp_number || null }
                : {}),
              ...(payload.preferred_language !== undefined
                ? { preferred_language: payload.preferred_language }
                : {}),
            }
          : prev
      );
    },
    [setLanguage, user]
  );

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  const logout = useCallback(async () => {
    cachedGoogleAccessToken = null;
    cachedGoogleTokenExpiresAt = 0;
    setHasWorkspaceToken(false);
    pendingDefaultsRef.current = undefined;
    clearPendingSignup();
    setPendingVerificationEmail(null);
    setUser(null);
    await Promise.allSettled([signOut(auth), signOut(workspaceAuth)]);
  }, []);

  const changeLanguage = useCallback(
    async (nextLang: Language) => {
      setLanguage(nextLang, true);
      if (user) {
        try {
          await updateOwnProfile(user.uid, { preferred_language: nextLang });
          setUser((prev) => (prev ? { ...prev, preferred_language: nextLang } : prev));
        } catch {
          // Keep the local language switch responsive even if offline.
        }
      }
    },
    [setLanguage, user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        pendingVerificationEmail,
        loginWithGoogle,
        loginWithEmail,
        signupWithEmail,
        resendVerification,
        refreshVerification,
        refreshProfile,
        sendPasswordReset,
        updateCampusId,
        updateContactDetails,
        getIdToken,
        hasWorkspaceToken,
        authorizeGooglePicker: authorizeGoogleWorkspace,
        authorizeGoogleWorkspace,
        clearGoogleAccessToken,
        logout,
        changeLanguage,
      }}
    >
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
