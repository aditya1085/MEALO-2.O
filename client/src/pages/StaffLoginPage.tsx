// Dedicated Shop Staff Login & Sign-Up portal (/staff/login) requiring Staff Login ID & Admin verification.

import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

type StaffAuthView = 'signin' | 'signup' | 'verify' | 'forgot';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;
const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/;

interface StaffLoginPageProps {
  onBackToMainLogin: () => void;
  onContinueOwnPortal: () => void;
}

export function StaffLoginPage({
  onBackToMainLogin,
  onContinueOwnPortal,
}: StaffLoginPageProps) {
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

  const [view, setView] = useState<StaffAuthView>(() =>
    pendingVerificationEmail ? 'verify' : 'signin'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sign In
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Sign Up
  const [fullName, setFullName] = useState('');
  const [staffLoginId, setStaffLoginId] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Verify email
  const [verifyEmailAddr, setVerifyEmailAddr] = useState(pendingVerificationEmail ?? '');
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [isResending, setIsResending] = useState(false);

  // Forgot password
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
      setResendCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownSec]);

  function switchView(nextView: StaffAuthView) {
    setView(nextView);
    setErrorMessage(null);
    setNoticeMessage(null);
  }

  function mapFirebaseAuthError(err: unknown): string {
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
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

  async function handleGoogleAuth(isSignUpMode: boolean) {
    setErrorMessage(null);
    setNoticeMessage(null);

    const normalizedStaffId = staffLoginId.trim().toUpperCase();
    if (isSignUpMode && !STAFF_ID_RE.test(normalizedStaffId)) {
      setErrorMessage(t('staffInvalidLoginIdError'));
      return;
    }

    setIsSubmitting(true);
    try {
      await loginWithGoogle(
        isSignUpMode
          ? { role: 'staff', campusId: normalizedStaffId }
          : undefined
      );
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

  async function handleSignUpSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    const trimmedName = fullName.trim();
    const normalizedStaffId = staffLoginId.trim().toUpperCase();
    const normalizedEmail = signupEmail.trim().toLowerCase();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setErrorMessage(t('errorInvalidName'));
      return;
    }
    if (!STAFF_ID_RE.test(normalizedStaffId)) {
      setErrorMessage(t('staffInvalidLoginIdError'));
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
        campusId: normalizedStaffId,
        email: normalizedEmail,
        password: signupPassword,
        preferredLanguage: language,
        role: 'staff',
      });
      setVerifyEmailAddr(normalizedEmail);
      setResendCooldownSec(45);
      setView('verify');
      setNoticeMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCheckVerified() {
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
    if (resendCooldownSec > 0 || isResending) return;
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsResending(true);
    try {
      await resendVerification();
      setResendCooldownSec(45);
      setNoticeMessage(t('verificationLinkSentNotice'));
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setIsResending(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setNoticeMessage(null);

    const normalizedEmail = forgotEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(normalizedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }

    setIsSubmitting(true);
    try {
      await sendPasswordReset(normalizedEmail);
      setNoticeMessage(t('resetLinkSentNotice'));
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        setNoticeMessage(t('resetLinkSentNotice'));
      } else {
        setErrorMessage(mapFirebaseAuthError(err));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const inputClass =
    'w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]';

  const signedInNonStaff = Boolean(user && user.role !== 'staff');
  const currentRoleLabel =
    user?.role === 'admin'
      ? t('roleAdmin')
      : user?.role === 'waste_collector'
        ? t('roleWasteCollector')
        : t('roleStudent');

  return (
    <div className="min-h-screen flex flex-col mealo-paper-surface text-[#1B243B]">
      {/* Top Bar */}
      <header className="h-14 bg-white/95 backdrop-blur-sm border-b border-[#E4DDD0] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-script text-2xl sm:text-3xl leading-none font-bold tracking-tight text-[#17378C] whitespace-nowrap shrink-0">
            {t('appName')}
          </span>
          <span className="text-[#E4DDD0] hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="hidden sm:inline text-xs font-semibold uppercase tracking-wider text-[#17378C] truncate">
            {t('staffPortalLabel')}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
          <button
            type="button"
            onClick={onBackToMainLogin}
            aria-label={t('backToStudentLogin')}
            title={t('backToStudentLogin')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#17378C] hover:underline cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{t('backToStudentLogin')}</span>
          </button>
          <PWAInstallButton variant="header" />
          <LanguageSwitch />
        </div>
      </header>
      <PWAInstallButton variant="banner" />

      <main className="flex-1 flex items-center justify-center px-4 py-6 sm:py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Cobalt Staff Desk Panel */}
          <aside className="lg:col-span-5 bg-[#17378C] text-[#FAF7F0] rounded-3xl p-7 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 text-[#E5A11E] text-xs font-semibold uppercase tracking-widest">
                <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('staffDeskKicker')}</span>
              </div>
              <h2 className="text-3xl font-bold tracking-tight text-white mt-2 text-balance">
                {t('staffDeskTitle')}
              </h2>
              <p className="text-sm text-white/80 mt-2 leading-relaxed">{t('staffDeskSubtitle')}</p>
            </div>

            <div className="space-y-4 border-y border-white/15 py-5">
              <div className="flex items-start gap-3">
                <ClipboardCheck className="w-4 h-4 text-[#E5A11E] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-white">{t('staffDeskItem1Title')}</p>
                  <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                    {t('staffDeskItem1Body')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <BadgeCheck className="w-4 h-4 text-[#E5A11E] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-white">{t('staffDeskItem2Title')}</p>
                  <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                    {t('staffDeskItem2Body')}
                  </p>
                </div>
              </div>
            </div>

            <div className="text-xs text-white/75 leading-relaxed">{t('staffLoginFooterNote')}</div>
          </aside>

          {/* Right Auth Card */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-8 shadow-[0_2px_10px_rgba(23,55,140,0.05)]">
              {signedInNonStaff && user ? (
                <div className="space-y-5">
                  <div className="flex items-start gap-3 p-4 rounded-2xl border border-[#E5A11E]/40 bg-[#E5A11E]/10">
                    <ShieldAlert className="w-5 h-5 text-[#B77911] mt-0.5 shrink-0" aria-hidden="true" />
                    <div>
                      <h1 className="text-xl font-bold text-[#1B243B]">
                        {t('staffAccessRequiredTitle')}
                      </h1>
                      <p className="text-sm text-[#5A6275] mt-1 leading-relaxed">
                        {t('staffAccessRequiredBody')}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#5A6275]">
                      {t('adminSignedInAsLabel')}
                    </p>
                    <p className="text-sm font-semibold text-[#1B243B] mt-1 break-all">
                      {user.email}
                    </p>
                    <p className="text-xs text-[#5A6275] mt-0.5">
                      {user.name} · {currentRoleLabel}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void logout();
                        switchView('signin');
                      }}
                      className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>{t('staffSwitchAccountButton')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onContinueOwnPortal}
                      className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-[#1B243B] font-semibold text-sm transition-colors cursor-pointer"
                    >
                      {t('adminContinueToOwnPortal')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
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
                        {t('staffSignUpTab')}
                      </button>
                    </div>
                  )}

                  {noticeMessage && (
                    <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/60 text-sm text-[#1B6B4A]">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{noticeMessage}</span>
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

                  {view === 'signin' && (
                    <div key="staff-signin" className="mealo-page-fade space-y-4">
                      <div>
                        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffSignInTitle')}</h1>
                        <p className="text-sm text-[#5A6275] mt-1">{t('staffSignInHelper')}</p>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleGoogleAuth(false)}
                        className="gsi-material-button w-full min-h-[48px] px-5 py-2.5 rounded-full border border-[#747775]/40 bg-white hover:bg-[#F8F9FA] disabled:opacity-60 text-[#1F1F1F] font-medium text-sm inline-flex items-center justify-center gap-3 shadow-[0_1px_2px_rgba(60,64,67,0.12)] transition-colors cursor-pointer"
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
                        <span>{t('signInWithGoogle')}</span>
                      </button>

                      <div className="flex items-center gap-3 text-xs text-[#5A6275]">
                        <div className="h-px flex-1 bg-[#E4DDD0]" />
                        <span>{t('orWithEmailDivider')}</span>
                        <div className="h-px flex-1 bg-[#E4DDD0]" />
                      </div>

                      <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                        <div>
                          <label htmlFor="staff-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                            {t('emailLabel')}
                          </label>
                          <input
                            id="staff-email"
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
                            <label htmlFor="staff-password" className="block text-sm font-semibold text-[#1B243B]">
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
                              id="staff-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="current-password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder={t('passwordPlaceholder')}
                              className={`${inputClass} pr-12`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((prev) => !prev)}
                              aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#5A6275] hover:text-[#17378C] cursor-pointer"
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
                          className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          <LogIn className="w-4 h-4" aria-hidden="true" />
                          <span>{isSubmitting ? t('signingIn') : t('staffSignInButton')}</span>
                        </button>
                      </form>
                    </div>
                  )}

                  {view === 'signup' && (
                    <div key="staff-signup" className="mealo-page-fade space-y-4">
                      <div>
                        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffSignUpTitle')}</h1>
                        <p className="text-sm text-[#5A6275] mt-1">{t('staffSignUpHelper')}</p>
                      </div>

                      <div className="rounded-2xl bg-[#EEF3FF] border border-[#C6D5F7] px-4 py-3 text-xs text-[#17378C] font-medium leading-relaxed">
                        {t('staffAdminVerifyNotice')}
                      </div>

                      <div>
                        <label htmlFor="staff-signup-id" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                          {t('staffLoginIdLabel')}
                        </label>
                        <input
                          id="staff-signup-id"
                          type="text"
                          value={staffLoginId}
                          onChange={(e) => setStaffLoginId(e.target.value.toUpperCase())}
                          placeholder={t('staffLoginIdPlaceholder')}
                          className={`${inputClass} uppercase tabular-nums`}
                        />
                        <p className="text-[11px] text-[#5A6275] mt-1">{t('staffLoginIdHint')}</p>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleGoogleAuth(true)}
                        className="w-full min-h-[48px] px-5 py-2.5 rounded-full border border-[#17378C]/35 bg-[#E9EFFB]/60 hover:bg-[#E9EFFB] disabled:opacity-60 text-[#17378C] font-bold text-sm inline-flex items-center justify-center gap-3 transition-colors cursor-pointer"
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
                        <span>{t('staffSignUpWithGoogle')}</span>
                      </button>

                      <div className="flex items-center gap-3 text-xs text-[#5A6275]">
                        <div className="h-px flex-1 bg-[#E4DDD0]" />
                        <span>{t('orWithEmailDivider')}</span>
                        <div className="h-px flex-1 bg-[#E4DDD0]" />
                      </div>

                      <form onSubmit={handleSignUpSubmit} className="space-y-4" noValidate>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label htmlFor="staff-signup-name" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                              {t('fullNameLabel')}
                            </label>
                            <input
                              id="staff-signup-name"
                              type="text"
                              autoComplete="name"
                              value={fullName}
                              onChange={(e) => setFullName(e.target.value)}
                              placeholder={t('fullNamePlaceholder')}
                              className={inputClass}
                            />
                          </div>

                          <div>
                            <label htmlFor="staff-signup-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                              {t('emailLabel')}
                            </label>
                            <input
                              id="staff-signup-email"
                              type="email"
                              autoComplete="email"
                              value={signupEmail}
                              onChange={(e) => setSignupEmail(e.target.value)}
                              placeholder={t('emailPlaceholder')}
                              className={inputClass}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label htmlFor="staff-signup-password" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                              {t('passwordLabel')}
                            </label>
                            <div className="relative">
                              <input
                                id="staff-signup-password"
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
                            <label htmlFor="staff-signup-confirm" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                              {t('confirmPasswordLabel')}
                            </label>
                            <input
                              id="staff-signup-confirm"
                              type={showSignupPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={signupConfirm}
                              onChange={(e) => setSignupConfirm(e.target.value)}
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
                          <span>{isSubmitting ? t('signingUp') : t('staffCreateAccountButton')}</span>
                        </button>
                      </form>
                    </div>
                  )}

                  {view === 'verify' && (
                    <div key="staff-verify" className="mealo-page-fade">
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
                        {verifyEmailAddr && (
                          <strong className="text-[#1B243B]">{verifyEmailAddr}</strong>
                        )}
                      </p>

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
                    <div key="staff-forgot" className="mealo-page-fade">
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

                      <form onSubmit={handleForgotSubmit} className="space-y-4" noValidate>
                        <div>
                          <label htmlFor="staff-forgot-email" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                            {t('emailLabel')}
                          </label>
                          <input
                            id="staff-forgot-email"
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
                </>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
