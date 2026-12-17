// Dedicated Waste Collector Login & Create Account portal (/collector/login) with Google & Email/Password auth.

import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { WasteZoneSelect } from '../components/WasteZoneSelect';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { CanteenLocation } from '../lib/types';
import { DEFAULT_CANTEEN_OPTIONS, fetchPublicWasteCanteens } from '../lib/wasteClient';

type CollectorAuthView = 'signin' | 'signup' | 'verify' | 'forgot';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

interface CollectorLoginPageProps {
  onBackToMainLogin: () => void;
  onContinueOwnPortal: () => void;
}

export function CollectorLoginPage({
  onBackToMainLogin,
  onContinueOwnPortal,
}: CollectorLoginPageProps) {
  const {
    user,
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

  const [view, setView] = useState<CollectorAuthView>(
    pendingVerificationEmail ? 'verify' : 'signin'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sign in state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Sign up state
  const [signupName, setSignupName] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signupZone, setSignupZone] = useState('');
  const [canteens, setCanteens] = useState<CanteenLocation[]>(DEFAULT_CANTEEN_OPTIONS);
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Verify email state
  const [resendCooldown, setResendCooldown] = useState(0);

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState('');

  useEffect(() => {
    void fetchPublicWasteCanteens().then((list) => {
      if (list.length > 0) setCanteens(list);
    });
  }, []);

  useEffect(() => {
    if (pendingVerificationEmail) {
      setView('verify');
    }
  }, [pendingVerificationEmail]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  function mapFirebaseAuthError(err: unknown): string {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    switch (code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
        return t('errorInvalidCredentials');
      case 'auth/user-not-found':
        return t('errorUserNotFound');
      case 'auth/invalid-email':
        return t('errorInvalidEmail');
      case 'auth/email-already-in-use':
        return t('errorEmailAlreadyRegistered');
      case 'auth/weak-password':
        return t('errorWeakPassword');
      case 'auth/email-not-verified':
        return t('errorEmailNotVerified');
      case 'auth/too-many-requests':
        return t('errorRateLimited');
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return t('errorGooglePopupClosed');
      case 'auth/popup-blocked':
        return t('errorPopupBlocked');
      case 'auth/unauthorized-domain':
        return t('errorUnauthorizedDomain');
      case 'auth/account-exists-with-different-credential':
        return t('errorAccountDifferentCredential');
      case 'auth/operation-not-allowed':
        return t('errorEmailProviderDisabled');
      case 'auth/network-request-failed':
        return t('errorNetwork');
      default:
        return t('errorGeneric');
    }
  }

  function switchView(nextView: CollectorAuthView) {
    setView(nextView);
    setErrorMessage(null);
    setNoticeMessage(null);
  }

  async function handleGoogleAuth(isSignUpMode: boolean) {
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsSubmitting(true);
    try {
      await loginWithGoogle({
        role: 'waste_collector',
        phone: isSignUpMode ? signupPhone.trim() : '',
        zone: isSignUpMode ? signupZone.trim() : '',
      });
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSignInSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmedEmail) || !password) {
      setErrorMessage(t('errorMissingCredentials'));
      return;
    }

    setIsSubmitting(true);
    try {
      await loginWithEmail(trimmedEmail, password);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/email-not-verified') {
        setView('verify');
        setErrorMessage(t('errorEmailNotVerified'));
      } else {
        setErrorMessage(mapFirebaseAuthError(err));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSignUpSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    const trimmedName = signupName.trim();
    const normalizedEmail = signupEmail.trim().toLowerCase();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setErrorMessage(t('errorInvalidName'));
      return;
    }
    if (!EMAIL_RE.test(normalizedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }
    if (!PASSWORD_RE.test(signupPassword)) {
      setErrorMessage(t('errorWeakPassword'));
      return;
    }
    if (signupPassword !== signupConfirm) {
      setErrorMessage(t('errorPasswordsMismatch'));
      return;
    }

    setIsSubmitting(true);
    try {
      await signupWithEmail({
        name: trimmedName,
        email: normalizedEmail,
        password: signupPassword,
        preferredLanguage: language,
        role: 'waste_collector',
        phone: signupPhone.trim(),
        zone: signupZone.trim(),
      });
      setResendCooldown(45);
      setView('verify');
      setNoticeMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRefreshVerification() {
    setErrorMessage(null);
    setNoticeMessage(null);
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
    if (resendCooldown > 0) return;
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsSubmitting(true);
    try {
      await resendVerification();
      setResendCooldown(45);
      setNoticeMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    const trimmed = forgotEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmed)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }

    setIsSubmitting(true);
    try {
      await sendPasswordReset(trimmed);
      setNoticeMessage(t('resetLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const signedInNonCollector = Boolean(user && user.role !== 'waste_collector');

  const roleLabel =
    user?.role === 'admin'
      ? t('roleAdmin')
      : user?.role === 'staff'
        ? t('roleStaff')
        : t('roleStudent');

  return (
    <div className="min-h-screen bg-[#FAF7F0] text-[#1B243B] flex flex-col">
      {/* Top Bar */}
      <header className="h-14 bg-white/95 backdrop-blur-sm border-b border-[#E4DDD0] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-script text-2xl sm:text-3xl leading-none font-bold tracking-tight text-[#17378C] whitespace-nowrap shrink-0">
            {t('appName')}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.14em] text-[#1B6B4A] pl-3 border-l border-[#E4DDD0]">
            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('collectorPortalLabel')}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
          <button
            type="button"
            onClick={onBackToMainLogin}
            aria-label={t('backToStudentLogin')}
            title={t('backToStudentLogin')}
            className="min-h-[34px] sm:min-h-[38px] px-2 sm:px-3 py-1.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#1B243B] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{t('backToStudentLogin')}</span>
          </button>
          <PWAInstallButton variant="header" />
          <LanguageSwitch />
        </div>
      </header>
      <PWAInstallButton variant="banner" />

      {/* Main Split Editorial Layout */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Left Panel: Waste Collector Operations Overview */}
          <section className="lg:col-span-5 bg-[#1B6B4A] text-white rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-[0_14px_34px_rgba(27,107,74,0.2)] relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-[#268C62]/45 blur-2xl"
            />
            <div className="relative space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#C8EEDB]">
                <Truck className="w-4 h-4" aria-hidden="true" />
                <span>{t('collectorDeskKicker')}</span>
              </div>

              <div className="space-y-3">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight">
                  {t('collectorDeskTitle')}
                </h1>
                <p className="text-sm text-white/85 leading-relaxed">
                  {t('collectorDeskSubtitle')}
                </p>
              </div>

              <div className="pt-2 space-y-4 border-t border-white/15">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">{t('collectorDeskItem1Title')}</p>
                  <p className="text-xs text-white/80 leading-relaxed">
                    {t('collectorDeskItem1Body')}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">{t('collectorDeskItem2Title')}</p>
                  <p className="text-xs text-white/80 leading-relaxed">
                    {t('collectorDeskItem2Body')}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">{t('collectorDeskItem3Title')}</p>
                  <p className="text-xs text-white/80 leading-relaxed">
                    {t('collectorDeskItem3Body')}
                  </p>
                </div>
              </div>
            </div>

            <div className="relative mt-8 pt-4 border-t border-white/15 text-xs text-white/75 flex items-center justify-between gap-2">
              <span>{t('collectorFooterNote')}</span>
              <span className="font-mono tracking-wider text-[#C8EEDB]">MEALO</span>
            </div>
          </section>

          {/* Right Panel: Sign In / Create Account Card */}
          <section className="lg:col-span-7 flex flex-col justify-center">
            <div className="w-full bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-8 shadow-[0_8px_28px_rgba(27,36,59,0.06)] space-y-6">
              {signedInNonCollector && user ? (
                /* Signed-in Non-Collector Role Gate */
                <div className="space-y-5 py-2">
                  <div className="flex items-start gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-[#FFF3D6] text-[#9A630A] flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-xl font-bold text-[#1B243B]">
                        {t('collectorAccessRequiredTitle')}
                      </h2>
                      <p className="text-sm text-[#5A6275] leading-relaxed">
                        {t('collectorAccessRequiredBody')}
                      </p>
                    </div>
                  </div>

                  <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4 space-y-1 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#5A6275]">
                      {t('adminSignedInAsLabel')}
                    </p>
                    <p className="font-bold text-[#1B243B]">{user.name}</p>
                    <p className="text-xs text-[#5A6275]">
                      {user.email} · <span className="font-semibold text-[#17378C]">{roleLabel}</span>
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full bg-[#1B6B4A] hover:bg-[#134E36] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>{t('collectorSwitchAccountButton')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onContinueOwnPortal}
                      className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-[#1B243B] text-sm font-semibold transition-colors cursor-pointer"
                    >
                      {t('adminContinueToOwnPortal')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Mode Switcher Tabs (Sign In | Create Account) */}
                  {(view === 'signin' || view === 'signup') && (
                    <div
                      role="tablist"
                      aria-label="Collector authentication mode"
                      className="grid grid-cols-2 p-1 rounded-full bg-[#FAF7F0] border border-[#E4DDD0]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'signin'}
                        onClick={() => switchView('signin')}
                        className={`min-h-[42px] rounded-full text-sm font-bold transition-colors cursor-pointer ${
                          view === 'signin'
                            ? 'bg-[#1B6B4A] text-white shadow-sm'
                            : 'text-[#5A6275] hover:text-[#1B243B]'
                        }`}
                      >
                        {t('tabSignIn')}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'signup'}
                        onClick={() => switchView('signup')}
                        className={`min-h-[42px] rounded-full text-sm font-bold transition-colors cursor-pointer ${
                          view === 'signup'
                            ? 'bg-[#1B6B4A] text-white shadow-sm'
                            : 'text-[#5A6275] hover:text-[#1B243B]'
                        }`}
                      >
                        {t('tabSignUp')}
                      </button>
                    </div>
                  )}

                  {errorMessage && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  {noticeMessage && (
                    <div className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6] text-sm text-[#1B6B4A]">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{noticeMessage}</span>
                    </div>
                  )}

                  {/* SIGN IN VIEW */}
                  {view === 'signin' && (
                    <div className="space-y-5">
                      <div>
                        <h2 className="text-2xl font-bold text-[#1B243B]">
                          {t('collectorSignInTitle')}
                        </h2>
                        <p className="text-sm text-[#5A6275] mt-1">{t('collectorSignInHelper')}</p>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleGoogleAuth(false)}
                        className="w-full min-h-[50px] px-5 py-3 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] disabled:opacity-60 text-[#1B243B] text-sm font-bold flex items-center justify-center gap-3 shadow-xs transition-colors cursor-pointer"
                      >
                        <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.94 6.72-4.94Z"
                          />
                        </svg>
                        <span>{t('collectorSignInWithGoogle')}</span>
                      </button>

                      <div className="relative flex items-center py-1">
                        <div className="flex-1 border-t border-[#E4DDD0]" />
                        <span className="px-3 text-xs font-medium text-[#5A6275]">
                          {t('collectorOrEmailDivider')}
                        </span>
                        <div className="flex-1 border-t border-[#E4DDD0]" />
                      </div>

                      <form onSubmit={(e) => void handleSignInSubmit(e)} className="space-y-4">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="collector-signin-email"
                            className="block text-xs font-semibold text-[#5A6275]"
                          >
                            {t('emailLabel')}
                          </label>
                          <input
                            id="collector-signin-email"
                            type="email"
                            autoComplete="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder={t('emailPlaceholder')}
                            className="w-full min-h-[48px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="collector-signin-password"
                              className="block text-xs font-semibold text-[#5A6275]"
                            >
                              {t('passwordLabel')}
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setForgotEmail(email);
                                switchView('forgot');
                              }}
                              className="text-xs font-semibold text-[#1B6B4A] hover:underline cursor-pointer"
                            >
                              {t('forgotPasswordLink')}
                            </button>
                          </div>
                          <div className="relative">
                            <input
                              id="collector-signin-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="current-password"
                              required
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder={t('passwordPlaceholder')}
                              className="w-full min-h-[48px] pl-4 pr-12 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((prev) => !prev)}
                              aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-[#5A6275] hover:text-[#1B243B] cursor-pointer"
                            >
                              {showPassword ? (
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
                          className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#1B6B4A] hover:bg-[#134E36] disabled:opacity-60 text-white text-sm font-bold transition-colors cursor-pointer"
                        >
                          {isSubmitting ? t('signingIn') : t('collectorSignInButton')}
                        </button>
                      </form>
                    </div>
                  )}

                  {/* SIGN UP / CREATE ACCOUNT VIEW */}
                  {view === 'signup' && (
                    <div className="space-y-5">
                      <div>
                        <h2 className="text-2xl font-bold text-[#1B243B]">
                          {t('collectorSignUpTitle')}
                        </h2>
                        <p className="text-sm text-[#5A6275] mt-1">{t('collectorSignUpHelper')}</p>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleGoogleAuth(true)}
                        className="w-full min-h-[50px] px-5 py-3 rounded-full border border-[#1B6B4A]/35 bg-[#DCF0E6]/45 hover:bg-[#DCF0E6]/80 disabled:opacity-60 text-[#134E36] text-sm font-bold flex items-center justify-center gap-3 transition-colors cursor-pointer"
                      >
                        <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.94 6.72-4.94Z"
                          />
                        </svg>
                        <span>{t('collectorSignUpWithGoogle')}</span>
                      </button>

                      <div className="relative flex items-center py-1">
                        <div className="flex-1 border-t border-[#E4DDD0]" />
                        <span className="px-3 text-xs font-medium text-[#5A6275]">
                          {t('collectorOrEmailDivider')}
                        </span>
                        <div className="flex-1 border-t border-[#E4DDD0]" />
                      </div>

                      <form onSubmit={(e) => void handleSignUpSubmit(e)} className="space-y-4">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="collector-signup-name"
                            className="block text-xs font-semibold text-[#5A6275]"
                          >
                            {t('fullNameLabel')}
                          </label>
                          <input
                            id="collector-signup-name"
                            type="text"
                            autoComplete="name"
                            required
                            maxLength={80}
                            value={signupName}
                            onChange={(e) => setSignupName(e.target.value)}
                            placeholder={t('fullNamePlaceholder')}
                            className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <label
                              htmlFor="collector-signup-phone"
                              className="block text-xs font-semibold text-[#5A6275]"
                            >
                              {t('wasteCollectorPhoneLabel')}
                            </label>
                            <input
                              id="collector-signup-phone"
                              type="tel"
                              autoComplete="tel"
                              maxLength={24}
                              value={signupPhone}
                              onChange={(e) => setSignupPhone(e.target.value)}
                              placeholder="+91 98765 43210"
                              className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="collector-signup-zone"
                              className="block text-xs font-semibold text-[#5A6275]"
                            >
                              {t('wasteCollectorZoneLabel')}
                            </label>
                            <WasteZoneSelect
                              id="collector-signup-zone"
                              value={signupZone}
                              onChange={setSignupZone}
                              canteens={canteens}
                              accent="green"
                            />
                          </div>
                        </div>
                        <p className="text-xs text-[#5A6275] -mt-2">
                          {t('collectorPhoneSmsHint')}
                        </p>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="collector-signup-email"
                            className="block text-xs font-semibold text-[#5A6275]"
                          >
                            {t('emailLabel')}
                          </label>
                          <input
                            id="collector-signup-email"
                            type="email"
                            autoComplete="email"
                            required
                            value={signupEmail}
                            onChange={(e) => setSignupEmail(e.target.value)}
                            placeholder={t('emailPlaceholder')}
                            className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <label
                              htmlFor="collector-signup-password"
                              className="block text-xs font-semibold text-[#5A6275]"
                            >
                              {t('passwordLabel')}
                            </label>
                            <div className="relative">
                              <input
                                id="collector-signup-password"
                                type={showSignupPassword ? 'text' : 'password'}
                                autoComplete="new-password"
                                required
                                value={signupPassword}
                                onChange={(e) => setSignupPassword(e.target.value)}
                                placeholder={t('passwordPlaceholder')}
                                className="w-full min-h-[46px] pl-4 pr-11 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowSignupPassword((prev) => !prev)}
                                aria-label={
                                  showSignupPassword ? t('hidePassword') : t('showPassword')
                                }
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-[#5A6275] hover:text-[#1B243B] cursor-pointer"
                              >
                                {showSignupPassword ? (
                                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                                ) : (
                                  <Eye className="w-4 h-4" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label
                              htmlFor="collector-signup-confirm"
                              className="block text-xs font-semibold text-[#5A6275]"
                            >
                              {t('confirmPasswordLabel')}
                            </label>
                            <input
                              id="collector-signup-confirm"
                              type={showSignupPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              required
                              value={signupConfirm}
                              onChange={(e) => setSignupConfirm(e.target.value)}
                              placeholder={t('confirmPasswordPlaceholder')}
                              className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                            />
                          </div>
                        </div>

                        <p className="text-xs text-[#5A6275]">{t('passwordRuleHint')}</p>

                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#1B6B4A] hover:bg-[#134E36] disabled:opacity-60 text-white text-sm font-bold transition-colors cursor-pointer"
                        >
                          {isSubmitting ? t('signingUp') : t('collectorCreateAccountButton')}
                        </button>
                      </form>

                      <p className="text-xs text-[#5A6275] leading-relaxed pt-2 border-t border-[#E4DDD0]">
                        {t('collectorNextStepNote')}
                      </p>
                    </div>
                  )}

                  {/* VERIFY EMAIL VIEW */}
                  {view === 'verify' && (
                    <div className="space-y-5 py-2">
                      <div className="flex items-start gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-[#DCF0E6] text-[#1B6B4A] flex items-center justify-center shrink-0">
                          <MailCheck className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="space-y-1">
                          <h2 className="text-xl font-bold text-[#1B243B]">{t('verifyTitle')}</h2>
                          <p className="text-sm text-[#5A6275] leading-relaxed">
                            {t('verifyLinkHelper')}
                          </p>
                          {pendingVerificationEmail && (
                            <p className="text-xs font-bold text-[#1B6B4A] pt-1">
                              {pendingVerificationEmail}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3">
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleRefreshVerification()}
                          className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full bg-[#1B6B4A] hover:bg-[#134E36] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <RefreshCw className="w-4 h-4" aria-hidden="true" />
                          <span>{t('verifyRefreshButton')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSubmitting || resendCooldown > 0}
                          onClick={() => void handleResendVerification()}
                          className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] disabled:opacity-60 text-[#1B243B] text-sm font-semibold cursor-pointer"
                        >
                          {resendCooldown > 0
                            ? `${resendCooldown}${t('resendWaitSuffix')}`
                            : t('verifyResendButton')}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          void logout();
                          switchView('signin');
                        }}
                        className="text-xs font-semibold text-[#5A6275] hover:text-[#1B243B] hover:underline cursor-pointer"
                      >
                        {t('backToSignIn')}
                      </button>
                    </div>
                  )}

                  {/* FORGOT PASSWORD VIEW */}
                  {view === 'forgot' && (
                    <form onSubmit={(e) => void handleForgotSubmit(e)} className="space-y-4">
                      <div>
                        <h2 className="text-2xl font-bold text-[#1B243B]">{t('forgotTitle')}</h2>
                        <p className="text-sm text-[#5A6275] mt-1">{t('forgotEmailHelper')}</p>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="collector-forgot-email"
                          className="block text-xs font-semibold text-[#5A6275]"
                        >
                          {t('emailLabel')}
                        </label>
                        <input
                          id="collector-forgot-email"
                          type="email"
                          autoComplete="email"
                          required
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          placeholder={t('emailPlaceholder')}
                          className="w-full min-h-[48px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:border-[#1B6B4A]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#1B6B4A] hover:bg-[#134E36] disabled:opacity-60 text-white text-sm font-bold transition-colors cursor-pointer"
                      >
                        {isSubmitting ? t('sendingCode') : t('sendResetLinkButton')}
                      </button>

                      <button
                        type="button"
                        onClick={() => switchView('signin')}
                        className="text-xs font-semibold text-[#1B6B4A] hover:underline cursor-pointer"
                      >
                        {t('backToSignIn')}
                      </button>
                    </form>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
