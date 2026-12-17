// Dedicated Administrator Login page (/admin/login) with Firebase Auth verification, role gate feedback, and direct handoff to Admin Payments & Account setup.

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Landmark,
  Lock,
  LogIn,
  LogOut,
  MailCheck,
  QrCode,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { UserRole } from '../lib/api';

type AdminAuthView = 'signin' | 'verify' | 'forgot';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AdminLoginPageProps {
  onBackToStudentLogin: () => void;
  onContinueToRole: (role: UserRole) => void;
}

export function AdminLoginPage({
  onBackToStudentLogin,
  onContinueToRole,
}: AdminLoginPageProps) {
  const {
    user,
    pendingVerificationEmail,
    loginWithGoogle,
    loginWithEmail,
    resendVerification,
    refreshVerification,
    sendPasswordReset,
    logout,
  } = useAuth();
  const { t } = useLanguage();

  const [view, setView] = useState<AdminAuthView>(() =>
    pendingVerificationEmail ? 'verify' : 'signin'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [verifyEmailAddr, setVerifyEmailAddr] = useState(pendingVerificationEmail ?? '');
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [isResending, setIsResending] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [connectWorkspaceOnSignIn, setConnectWorkspaceOnSignIn] = useState(true);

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

  function switchView(nextView: AdminAuthView) {
    setView(nextView);
    setErrorMessage(null);
    setInfoMessage(null);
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
      await loginWithGoogle({ requestWorkspace: connectWorkspaceOnSignIn });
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

  async function handleSwitchAccount() {
    setErrorMessage(null);
    setInfoMessage(null);
    await logout();
    setView('signin');
  }

  const inputClass =
    'w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]';

  const nonAdminSignedIn = Boolean(user && user.role !== 'admin');
  const currentRoleLabel =
    user?.role === 'staff'
      ? t('roleStaff')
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
          <span className="hidden sm:inline text-xs font-semibold uppercase tracking-wider text-[#5A6275] truncate">
            {t('adminPortalLabel')}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
          <button
            type="button"
            onClick={onBackToStudentLogin}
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
          {/* Left Executive Cobalt Panel */}
          <aside className="lg:col-span-5 bg-[#10286B] text-[#FAF7F0] rounded-3xl p-7 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 text-[#E5A11E] text-xs font-semibold uppercase tracking-widest">
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('adminDeskKicker')}</span>
              </div>
              <h2 className="text-3xl font-bold tracking-tight text-white mt-2 text-balance">
                {t('adminDeskTitle')}
              </h2>
              <p className="text-sm text-white/80 mt-2 leading-relaxed">
                {t('adminDeskSubtitle')}
              </p>
            </div>

            <div className="space-y-4 border-y border-white/15 py-5">
              <div className="flex items-start gap-3">
                <Landmark className="w-4 h-4 text-[#E5A11E] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-white">{t('adminDeskItem1Title')}</p>
                  <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                    {t('adminDeskItem1Body')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <QrCode className="w-4 h-4 text-[#E5A11E] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-white">{t('adminDeskItem2Title')}</p>
                  <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                    {t('adminDeskItem2Body')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <SlidersHorizontal
                  className="w-4 h-4 text-[#E5A11E] mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-semibold text-white">{t('adminDeskItem3Title')}</p>
                  <p className="text-xs text-white/75 mt-0.5 leading-relaxed">
                    {t('adminDeskItem3Body')}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-white/75">
              <Lock className="w-3.5 h-3.5 text-[#E5A11E] shrink-0" aria-hidden="true" />
              <span>{t('adminRestrictedFooter')}</span>
            </div>
          </aside>

          {/* Right Admin Sign-In Card */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-8 shadow-[0_2px_10px_rgba(23,55,140,0.05)]">
              {nonAdminSignedIn && user ? (
                <div className="mealo-page-fade space-y-5">
                  <div className="flex items-start gap-3 p-4 rounded-2xl border border-[#E5A11E]/40 bg-[#E5A11E]/10">
                    <AlertCircle
                      className="w-5 h-5 text-[#B77911] mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div>
                      <h1 className="text-xl font-bold text-[#1B243B]">
                        {t('adminAccessRequiredTitle')}
                      </h1>
                      <p className="text-sm text-[#5A6275] mt-1 leading-relaxed">
                        {t('adminAccessRequiredBody')}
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
                      onClick={() => void handleSwitchAccount()}
                      className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>{t('adminSwitchAccountButton')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onContinueToRole(user.role)}
                      className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-[#1B243B] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <span>{t('adminContinueToOwnPortal')}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : view === 'signin' ? (
                <div key="admin-signin" className="mealo-page-fade">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#17378C] mb-1">
                    {t('adminPortalLabel')}
                  </p>
                  <h1 className="text-2xl font-bold text-[#1B243B] mb-1.5 text-balance">
                    {t('adminSignInTitle')}
                  </h1>
                  <p className="text-sm text-[#5A6275] mb-5">{t('adminSignInHelper')}</p>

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
                    <span>{t('adminSignInWithGoogle')}</span>
                  </button>

                  <label className="mt-3 flex items-start gap-2.5 text-xs text-[#5A6275] cursor-pointer select-none px-1">
                    <input
                      type="checkbox"
                      checked={connectWorkspaceOnSignIn}
                      onChange={(e) => setConnectWorkspaceOnSignIn(e.target.checked)}
                      className="mt-0.5 rounded border-[#D6CCBC] text-[#17378C] focus:ring-[#17378C]"
                    />
                    <span>{t('adminConnectWorkspaceOnLoginLabel')}</span>
                  </label>

                  <div className="my-5 flex items-center gap-3 text-xs text-[#5A6275]">
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                    <span>{t('adminOrEmailDivider')}</span>
                    <div className="h-px flex-1 bg-[#E4DDD0]" />
                  </div>

                  <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                    <div>
                      <label
                        htmlFor="admin-login-email"
                        className="block text-sm font-semibold text-[#1B243B] mb-1.5"
                      >
                        {t('adminEmailLabel')}
                      </label>
                      <input
                        id="admin-login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('adminEmailPlaceholder')}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="admin-login-password"
                          className="block text-sm font-semibold text-[#1B243B]"
                        >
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
                          id="admin-login-password"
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
                      <span>{isSubmitting ? t('signingIn') : t('adminSignInButton')}</span>
                    </button>
                  </form>

                  <p className="mt-5 pt-4 border-t border-[#E4DDD0] text-xs text-[#5A6275] leading-relaxed">
                    {t('adminNextStepNote')}
                  </p>
                </div>
              ) : view === 'verify' ? (
                <div key="admin-verify" className="mealo-page-fade">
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
              ) : (
                <div key="admin-forgot" className="mealo-page-fade">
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
                      <label
                        htmlFor="admin-forgot-email"
                        className="block text-sm font-semibold text-[#1B243B] mb-1.5"
                      >
                        {t('adminEmailLabel')}
                      </label>
                      <input
                        id="admin-forgot-email"
                        type="email"
                        autoComplete="email"
                        value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)}
                        placeholder={t('adminEmailPlaceholder')}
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
          </div>
        </div>
      </main>
    </div>
  );
}
