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
import { auth, googleProvider } from '../lib/firebase';
import { ensureUserProfile, normalizeWhatsappNumber, updateOwnProfile } from '../lib/firestoreApi';
import { useLanguage } from './LanguageContext';

interface SignupDefaults {
  name: string;
  campusId: string;
  whatsappNumber: string;
  preferredLanguage: Language;
}

// Keep Google Workspace OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedGoogleAccessToken: string | null = null;

interface AuthContextValue {
  user: AuthUser | null;
  authReady: boolean;
  pendingVerificationEmail: string | null;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (params: {
    name: string;
    campusId: string;
    whatsappNumber: string;
    email: string;
    password: string;
    preferredLanguage: Language;
  }) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  updateCampusId: (campusId: string) => Promise<void>;
  updateContactDetails: (updates: { campusId?: string; whatsappNumber?: string }) => Promise<void>;
  getIdToken: () => Promise<string | null>;
  authorizeGooglePicker: (forceRefresh?: boolean) => Promise<string>;
  clearGoogleAccessToken: () => void;
  logout: () => Promise<void>;
  changeLanguage: (lang: Language) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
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
      const profile = await ensureUserProfile(firebaseUser, pendingDefaultsRef.current);
      pendingDefaultsRef.current = undefined;
      setPendingVerificationEmail(null);
      setUser(profile);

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
        setUser(null);
        setPendingVerificationEmail(null);
        setAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        cachedGoogleAccessToken = null;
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

  const loginWithGoogle = useCallback(async () => {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedGoogleAccessToken = credential.accessToken;
    }
  }, []);

  const authorizeGooglePicker = useCallback(async (forceRefresh = false): Promise<string> => {
    if (!forceRefresh && cachedGoogleAccessToken) {
      return cachedGoogleAccessToken;
    }

    const currentUser = auth.currentUser;
    const hasGoogleProvider =
      currentUser?.providerData.some((provider) => provider.providerId === 'google.com') ?? false;

    const result =
      currentUser && hasGoogleProvider
        ? await reauthenticateWithPopup(currentUser, googleProvider)
        : await signInWithPopup(auth, googleProvider);

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('missing_google_access_token');
    }
    cachedGoogleAccessToken = credential.accessToken;
    return credential.accessToken;
  }, []);

  const clearGoogleAccessToken = useCallback(() => {
    cachedGoogleAccessToken = null;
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
      campusId: string;
      whatsappNumber: string;
      email: string;
      password: string;
      preferredLanguage: Language;
    }) => {
      const trimmedName = params.name.trim();
      const normalizedCampus = params.campusId.trim().toUpperCase();
      const normalizedEmail = params.email.trim().toLowerCase();

      pendingDefaultsRef.current = {
        name: trimmedName,
        campusId: normalizedCampus,
        whatsappNumber: params.whatsappNumber,
        preferredLanguage: params.preferredLanguage,
      };

      const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, params.password);
      await updateProfile(cred.user, { displayName: trimmedName });
      await sendEmailVerification(cred.user);
      setPendingVerificationEmail(normalizedEmail);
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
    async (updates: { campusId?: string; whatsappNumber?: string }) => {
      if (!user) return;
      const payload: { campus_id?: string; whatsapp_number?: string } = {};
      if (typeof updates.campusId === 'string') {
        payload.campus_id = updates.campusId.trim().toUpperCase();
      }
      if (typeof updates.whatsappNumber === 'string') {
        payload.whatsapp_number = normalizeWhatsappNumber(updates.whatsappNumber) ?? '';
      }
      await updateOwnProfile(user.uid, payload);
      setUser((prev) =>
        prev
          ? {
              ...prev,
              ...(payload.campus_id !== undefined ? { campus_id: payload.campus_id || null } : {}),
              ...(payload.whatsapp_number !== undefined
                ? { whatsapp_number: payload.whatsapp_number || null }
                : {}),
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
    pendingDefaultsRef.current = undefined;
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
        authorizeGooglePicker,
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
