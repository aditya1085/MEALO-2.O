// Editorial cobalt & cream split auth screen powered by Firebase Auth (Google Sign-In, Email/Password, Email Verification, Forgot Password).

import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { CanteenPosterIllustration } from '../components/CafeDoodles';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

type AuthView = 'signin' | 'signup' | 'verify' | 'forgot';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAMPUS_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;

interface LoginPageProps {
  onOpenAdminLogin: () => void;
  onOpenCollectorLogin: () => void;
  onOpenStaffLogin: () => void;
}

export function LoginPage({
  onOpenAdminLogin,
  onOpenCollectorLogin,
  onOpenStaffLogin,
}: LoginPageProps) {
  const {
    pendingVerificationEmail,
    loginWithGoogle,
    loginWithEmail,
    signupWithEmail,
    resendVerification,
    refreshVerification,
    sendPasswordReset,
    logout,
  } = useAuth();
  const { language, t } = useLanguage();

  const [view, setView] = useState<AuthView>(() =>
    pendingVerificationEmail ? 'verify' : 'signin'
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sign In state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showSignInPassword, setShowSignInPassword] = useState(false);

  // Sign Up state
  const [fullName, setFullName] = useState('');
  const [campusId, setCampusId] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Email verification state
  const [verifyEmailAddr, setVerifyEmailAddr] = useState(pendingVerificationEmail ?? '');
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [isResending, setIsResending] = useState(false);

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState('');

  useEffect(() => {
    if (pendingVerificationEmail) {
      setVerifyEmailAddr(pendingVerificationEmail);
      setView('verify');
    }
  }, [pendingVerificationEmail]);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownSec]);

  function switchView(nextView: AuthView) {
    setView(nextView);
    setErrorMessage(null);
    setInfoMessage(null);
  }

  function mapFirebaseAuthError(err: unknown): string {
    const code = typeof (err as { code?: unknown })?.code === 'string'
      ? (err as { code: string }).code
      : '';

    switch (code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/invalid-login-credentials':
        return t('errorInvalidCredentials');
      case 'auth/user-not-found':
        return t('errorUserNotFound');
      case 'auth/invalid-email':
        return t('errorInvalidEmail');
      case 'auth/email-already-in-use':
        return t('errorEmailAlreadyRegistered');
      case 'auth/weak-password':
        return t('errorWeakPassword');
      case 'auth/too-many-requests':
        return t('errorRateLimited');
      case 'auth/operation-not-allowed':
        return t('errorEmailProviderDisabled');
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return t('errorGooglePopupClosed');
      case 'auth/popup-blocked':
        return t('errorPopupBlocked');
      case 'auth/unauthorized-domain':
        return t('errorUnauthorizedDomain');
      case 'auth/account-exists-with-different-credential':
        return t('errorAccountDifferentCredential');
      case 'auth/email-not-verified':
        return t('errorEmailNotVerified');
      case 'auth/network-request-failed':
        return t('errorNetwork');
      default:
        console.error('Firebase Auth error:', code || err);
        return t('errorGeneric');
    }
  }

  async function handleGoogleAuth() {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSubmitting(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSignInSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setErrorMessage(t('errorMissingCredentials'));
      return;
    }
    if (!EMAIL_RE.test(normalizedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }

    setIsSubmitting(true);
    try {
      await loginWithEmail(normalizedEmail, password);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/email-not-verified') {
        setVerifyEmailAddr(normalizedEmail);
        setView('verify');
        setErrorMessage(t('errorEmailNotVerified'));
        return;
      }
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSignUpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedName = fullName.trim();
    const normalizedCampusId = campusId.trim().toUpperCase();
    const normalizedEmail = signupEmail.trim().toLowerCase();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setErrorMessage(t('errorInvalidName'));
      return;
    }
    if (!CAMPUS_ID_RE.test(normalizedCampusId)) {
      setErrorMessage(t('errorInvalidCampusId'));
      return;
    }
    if (!EMAIL_RE.test(normalizedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }
    if (
      signupPassword.length < 8 ||
      signupPassword.length > 128 ||
      !/[A-Za-z]/.test(signupPassword) ||
      !/\d/.test(signupPassword)
    ) {
      setErrorMessage(t('errorWeakPassword'));
      return;
    }
    if (signupPassword !== signupConfirmPassword) {
      setErrorMessage(t('errorPasswordsMismatch'));
      return;
    }

    setIsSubmitting(true);
    try {
      await signupWithEmail({
        name: trimmedName,
        campusId: normalizedCampusId,
        email: normalizedEmail,
        password: signupPassword,
        preferredLanguage: language,
      });
      setVerifyEmailAddr(normalizedEmail);
      setResendCooldownSec(45);
      setView('verify');
      setInfoMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCheckVerified() {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSubmitting(true);
    try {
      const verified = await refreshVerification();
      if (!verified) {
        setErrorMessage(t('verifyNotYetNotice'));
      }
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResendVerification() {
    if (resendCooldownSec > 0 || isResending) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setIsResending(true);
    try {
      await resendVerification();
      setResendCooldownSec(45);
      setInfoMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsResending(false);
    }
  }

  async function handleForgotSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const normalizedEmail = forgotEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(normalizedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }

    setIsSubmitting(true);
    try {
      await sendPasswordReset(normalizedEmail);
      setInfoMessage(t('resetLinkSentNotice'));
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        setInfoMessage(t('resetLinkSentNotice'));
      } else {
        setErrorMessage(mapFirebaseAuthError(err));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const inputClass =
    'w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]';

  const googleButton = (
    <button
      type="button"
      disabled={isSubmitting}
      onClick={() => void handleGoogleAuth()}
      className="gsi-material-button w-full min-h-[48px] px-5 py-2.5 rounded-full border border-[#747775]/40 bg-white hover:bg-[#F8F9FA] active:bg-[#F1F3F4] disabled:opacity-60 text-[#1F1F1F] font-medium text-sm inline-flex items-center justify-center gap-3 shadow-[0_1px_2px_rgba(60,64,67,0.12)] transition-colors cursor-pointer"
    >
      <svg
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className="w-5 h-5 shrink-0 block"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
        <path fill="none" d="M0 0h48v48H0z" />
      </svg>
      <span>{t('signInWithGoogle')}</span>
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col mealo-paper-surface text-[#1B243B]">
      {/* Top Bar */}
      <header className="h-14 bg-white/95 backdrop-blur-sm border-b border-[#E4DDD0] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <span className="font-script text-2xl sm:text-3xl leading-none font-bold tracking-tight text-[#17378C] whitespace-nowrap shrink-0">
          {t('appName')}
        </span>
        <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={onOpenStaffLogin}
            className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer whitespace-nowrap"
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('staffLoginLink')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenCollectorLogin}
            className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B6B4A] hover:underline cursor-pointer whitespace-nowrap"
          >
            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('collectorLoginLink')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenAdminLogin}
            className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('adminLoginLink')}</span>
          </button>
          <PWAInstallButton variant="header" />
          <LanguageSwitch />
        </div>
      </header>
      <PWAInstallButton variant="banner" />

      <main className="flex-1 flex items-center justify-center px-4 py-6 sm:py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Cobalt Illustrated Brand Poster */}
          <aside className="lg:col-span-5 bg-[#17378C] text-[#FAF7F0] rounded-3xl p-7 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <p className="font-script text-2xl text-[#E5A11E] leading-snug">{t('tagline')}</p>
              <h2 className="text-3xl font-bold tracking-tight text-white mt-1 text-balance">
                {t('appName')}
              </h2>
            </div>

            <div className="py-2 flex items-center justify-center text-[#FAF7F0]">
              <CanteenPosterIllustration className="w-full max-w-[270px] h-auto" />
            </div>

            <div className="border-t border-white/15 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-white/80">
              <span>{t('howItWorksStep1')}</span>
              <span aria-hidden="true">·</span>
              <span>{t('howItWorksStep2')}</span>
              <span aria-hidden="true">·</span>
              <span>{t('howItWorksStep3')}</span>
            </div>
          </aside>

          {/* Right Auth Card */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-8 shadow-[0_2px_10px_rgba(23,55,140,0.05)]">
              {(view === 'signin' || view === 'signup') && (
                <div className="inline-flex rounded-full border border-[#E4DDD0] bg-[#FAF7F0] p-1 mb-6">
                  <button
                    type="button"
                    onClick={() => switchView('signin')}
                    className={`min-h-[38px] px-5 py-1.5 rounded-full text-sm font-semibold transition-colors cursor-pointer ${
                      view === 'signin'
                        ? 'bg-[#17378C] text-white'
                        : 'text-[#5A6275] hover:text-[#1B243B]'
                    }`}
                  >
                    {t('tabSignIn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchView('signup')}
                    className={`min-h-[38px] px-5 py-1.5 rounded-full text-sm font-semibold transition-colors cursor-pointer ${
                      view === 'signup'
                        ? 'bg-[#17378C] text-white'
                        : 'text-[#5A6275] hover:text-[#1B243B]'
                    }`}
                  >
                    {t('tabSignUp')}
                  </button>
                </div>
              )}

              {view === 'signin' && (
                <div key="signin" className="mealo-page-fade">
                  <h1 className="text-2xl font-bold text-[#17378C] mb-1.5 text-balance">
                    {t('loginTitle')}
                  </h1>
                  <p className="text-sm text-[#5A6275] mb-5">{t('loginHelper')}</p>

                  {infoMessage && (
                    <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/60 text-sm text-[#1B6B4A]">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{infoMessage}</span>
                    </div>
                  )}

                  {errorMessage && (
                    <div
                      role="alert"
                      className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {googleButton}

                  <div className="my-5 flex items-center gap-3 text-xs text-[#5A6275]">
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                    <span>{t('orWithEmailDivider')}</span>
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                  </div>

                  <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                    <div>
                      <label htmlFor="login-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                        {t('emailLabel')}
                      </label>
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('emailPlaceholder')}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="login-password" className="block text-sm font-semibold text-[#1B243B]">
                          {t('passwordLabel')}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            if (email.includes('@')) setForgotEmail(email.trim());
                            switchView('forgot');
                          }}
                          className="text-xs font-semibold text-[#17378C] hover:underline cursor-pointer"
                        >
                          {t('forgotPasswordLink')}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showSignInPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={t('passwordPlaceholder')}
                          className={`${inputClass} pr-12`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignInPassword((prev) => !prev)}
                          aria-label={showSignInPassword ? t('hidePassword') : t('showPassword')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#5A6275] hover:text-[#17378C] cursor-pointer"
                        >
                          {showSignInPassword ? (
                            <EyeOff className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Eye className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" aria-hidden="true" />
                      <span>{isSubmitting ? t('signingIn') : t('signInButton')}</span>
                    </button>
                  </form>

                  <div className="mt-5 pt-4 border-t border-[#E4DDD0] space-y-2.5 text-xs text-[#5A6275]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{t('staffLoginPrompt')}</span>
                      <button
                        type="button"
                        onClick={onOpenStaffLogin}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#17378C] hover:underline cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('staffLoginOpenLink')}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{t('collectorLoginPrompt')}</span>
                      <button
                        type="button"
                        onClick={onOpenCollectorLogin}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#1B6B4A] hover:underline cursor-pointer"
                      >
                        <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('collectorLoginOpenLink')}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{t('adminLoginPrompt')}</span>
                      <button
                        type="button"
                        onClick={onOpenAdminLogin}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#17378C] hover:underline cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('adminLoginOpenLink')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {view === 'signup' && (
                <div key="signup" className="mealo-page-fade">
                  <h1 className="text-2xl font-bold text-[#17378C] mb-1.5 text-balance">
                    {t('signupTitle')}
                  </h1>
                  <p className="text-sm text-[#5A6275] mb-5">{t('signupHelper')}</p>

                  {errorMessage && (
                    <div
                      role="alert"
                      className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {googleButton}

                  <div className="my-5 flex items-center gap-3 text-xs text-[#5A6275]">
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                    <span>{t('orWithEmailDivider')}</span>
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                  </div>

                  <form onSubmit={handleSignUpSubmit} className="space-y-4" noValidate>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="signup-name" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                          {t('fullNameLabel')}
                        </label>
                        <input
                          id="signup-name"
                          type="text"
                          autoComplete="name"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder={t('fullNamePlaceholder')}
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label htmlFor="signup-campus-id" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                          {t('campusIdLabel')}
                        </label>
                        <input
                          id="signup-campus-id"
                          type="text"
                          value={campusId}
                          onChange={(e) => setCampusId(e.target.value.toUpperCase())}
                          placeholder={t('campusIdPlaceholder')}
                          className={`${inputClass} uppercase tabular-nums`}
                        />
                        <p className="text-[11px] text-[#5A6275] mt-1">{t('campusIdHint')}</p>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="signup-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                        {t('emailLabel')}
                      </label>
                      <input
                        id="signup-email"
                        type="email"
                        autoComplete="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder={t('emailPlaceholder')}
                        className={inputClass}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="signup-password" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                          {t('passwordLabel')}
                        </label>
                        <div className="relative">
                          <input
                            id="signup-password"
                            type={showSignupPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={signupPassword}
                            onChange={(e) => setSignupPassword(e.target.value)}
                            placeholder={t('passwordPlaceholder')}
                            className={`${inputClass} pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignupPassword((prev) => !prev)}
                            aria-label={showSignupPassword ? t('hidePassword') : t('showPassword')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#5A6275] hover:text-[#17378C] cursor-pointer"
                          >
                            {showSignupPassword ? (
                              <EyeOff className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <Eye className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="signup-confirm-password" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                          {t('confirmPasswordLabel')}
                        </label>
                        <input
                          id="signup-confirm-password"
                          type={showSignupPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={signupConfirmPassword}
                          onChange={(e) => setSignupConfirmPassword(e.target.value)}
                          placeholder={t('confirmPasswordPlaceholder')}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <p className="text-xs text-[#5A6275]">{t('passwordRuleHint')}</p>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" aria-hidden="true" />
                      <span>{isSubmitting ? t('signingUp') : t('signupButton')}</span>
                    </button>
                  </form>
                </div>
              )}

              {view === 'verify' && (
                <div key="verify" className="mealo-page-fade">
                  <button
                    type="button"
                    onClick={() => {
                      void logout();
                      switchView('signin');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline mb-4 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('backToSignIn')}</span>
                  </button>

                  <h1 className="text-2xl font-bold text-[#17378C] mb-1.5">{t('verifyTitle')}</h1>
                  <p className="text-sm text-[#5A6275] mb-5">
                    {t('verifyLinkHelper')}{' '}
                    {verifyEmailAddr && <strong className="text-[#1B243B]">{verifyEmailAddr}</strong>}
                  </p>

                  {infoMessage && (
                    <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/60 text-sm text-[#1B6B4A]">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{infoMessage}</span>
                    </div>
                  )}

                  {errorMessage && (
                    <div
                      role="alert"
                      className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleCheckVerified()}
                    className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <MailCheck className="w-4 h-4" aria-hidden="true" />
                    <span>{isSubmitting ? t('verifyingCode') : t('verifyRefreshButton')}</span>
                  </button>

                  <div className="mt-4 flex items-center justify-between pt-4 border-t border-[#E4DDD0]">
                    <button
                      type="button"
                      disabled={resendCooldownSec > 0 || isResending}
                      onClick={() => void handleResendVerification()}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] disabled:text-[#5A6275] hover:underline cursor-pointer disabled:cursor-not-allowed"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isResending
                          ? t('resendingCode')
                          : resendCooldownSec > 0
                            ? `${resendCooldownSec}${t('resendWaitSuffix')}`
                            : t('verifyResendButton')}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {view === 'forgot' && (
                <div key="forgot" className="mealo-page-fade">
                  <button
                    type="button"
                    onClick={() => switchView('signin')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17378C] hover:underline mb-4 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('backToSignIn')}</span>
                  </button>

                  <h1 className="text-2xl font-bold text-[#17378C] mb-1.5">{t('forgotTitle')}</h1>
                  <p className="text-sm text-[#5A6275] mb-5">{t('forgotEmailHelper')}</p>

                  {infoMessage && (
                    <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/60 text-sm text-[#1B6B4A]">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{infoMessage}</span>
                    </div>
                  )}

                  {errorMessage && (
                    <div
                      role="alert"
                      className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <form onSubmit={handleForgotSubmit} className="space-y-4" noValidate>
                    <div>
                      <label htmlFor="forgot-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                        {t('emailLabel')}
                      </label>
                      <input
                        id="forgot-email"
                        type="email"
                        autoComplete="email"
                        value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)}
                        placeholder={t('emailPlaceholder')}
                        className={inputClass}
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" aria-hidden="true" />
                      <span>{isSubmitting ? t('sendingCode') : t('sendResetLinkButton')}</span>
                    </button>
                  </form>
                </div>
              )}
            </section>
            <div className="mt-4 bg-white/90 border border-[#E4DDD0] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#17378C]">{t('accountAppCardTitle')}</p>
                <p className="text-[11px] text-[#5A6275] leading-snug">{t('accountAppCardHelper')}</p>
              </div>
              <PWAInstallButton variant="pill" showInstalledBadge />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
