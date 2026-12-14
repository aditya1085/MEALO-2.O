// Firebase Authentication context synchronizing verified users with Firestore /users/{uid} profiles and in-memory Google OAuth token caching.

import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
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
import { auth, googleDriveProvider, googleProvider } from '../lib/firebase';
import { ensureUserProfile, updateOwnProfile } from '../lib/firestoreApi';
import { registerCollectorSelfProfile } from '../lib/wasteClient';
import { useLanguage } from './LanguageContext';

interface SignupDefaults {
  email?: string;
  name: string;
  campusId: string;
  preferredLanguage: Language;
  role?: 'student' | 'waste_collector';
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

interface AuthContextValue {
  user: AuthUser | null;
  authReady: boolean;
  pendingVerificationEmail: string | null;
  loginWithGoogle: (options?: {
    role?: 'student' | 'waste_collector';
    phone?: string;
    zone?: string;
  }) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (params: {
    name: string;
    campusId?: string;
    email: string;
    password: string;
    preferredLanguage: Language;
    role?: 'student' | 'waste_collector';
    phone?: string;
    zone?: string;
  }) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  updateCampusId: (campusId: string) => Promise<void>;
  updateContactDetails: (updates: { campusId?: string }) => Promise<void>;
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
        setHasWorkspaceToken(false);
        setUser(null);
        setPendingVerificationEmail(null);
        setAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        cachedGoogleAccessToken = null;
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
      role?: 'student' | 'waste_collector';
      phone?: string;
      zone?: string;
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
      } else {
        pendingDefaultsRef.current = undefined;
      }

      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        pendingDefaultsRef.current = undefined;
        throw err;
      }
    },
    []
  );

  const authorizeGoogleWorkspace = useCallback(async (forceRefresh = false): Promise<string> => {
    if (!forceRefresh && cachedGoogleAccessToken) {
      return cachedGoogleAccessToken;
    }

    const currentUser = auth.currentUser;
    const hasGoogleProvider =
      currentUser?.providerData.some((provider) => provider.providerId === 'google.com') ?? false;

    const result =
      currentUser && hasGoogleProvider
        ? await reauthenticateWithPopup(currentUser, googleDriveProvider)
        : await signInWithPopup(auth, googleDriveProvider);

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('missing_google_access_token');
    }
    cachedGoogleAccessToken = credential.accessToken;
    setHasWorkspaceToken(true);
    return credential.accessToken;
  }, []);

  const clearGoogleAccessToken = useCallback(() => {
    cachedGoogleAccessToken = null;
    setHasWorkspaceToken(false);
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
      role?: 'student' | 'waste_collector';
      phone?: string;
      zone?: string;
    }) => {
      const trimmedName = params.name.trim();
      const normalizedCampus = (params.campusId || '').trim().toUpperCase();
      const normalizedEmail = params.email.trim().toLowerCase();
      const defaults: SignupDefaults = {
        email: normalizedEmail,
        name: trimmedName,
        campusId: normalizedCampus,
        preferredLanguage: params.preferredLanguage,
        role: params.role === 'waste_collector' ? 'waste_collector' : 'student',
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
    async (updates: { campusId?: string }) => {
      if (!user) return;
      const payload: { campus_id?: string } = {};
      if (typeof updates.campusId === 'string') {
        payload.campus_id = updates.campusId.trim().toUpperCase();
      }
      await updateOwnProfile(user.uid, payload);
      setUser((prev) =>
        prev
          ? {
              ...prev,
              ...(payload.campus_id !== undefined ? { campus_id: payload.campus_id || null } : {}),
            }
          : prev
      );
    },
    [user]
  );

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  const logout = useCallback(async () => {
    cachedGoogleAccessToken = null;
    setHasWorkspaceToken(false);
    pendingDefaultsRef.current = undefined;
    clearPendingSignup();
    setPendingVerificationEmail(null);
    setUser(null);
    await signOut(auth);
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
