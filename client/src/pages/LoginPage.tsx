// AI-assisted draft - reviewed by team
// Editorial cobalt & cream split login screen with hand-drawn illustration, sign-in form, and demo quick-fill accounts.

import { AlertCircle, LogIn, UserCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { CanteenPosterIllustration } from '../components/CafeDoodles';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { ApiError, AuthUser } from '../lib/api';

interface DemoAccount {
  roleKey: 'roleStudent' | 'roleStaff' | 'roleAdmin';
  name: string;
  email: string;
  password: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { roleKey: 'roleStudent', name: 'Aarav Sharma', email: 'aarav@mealo.edu', password: 'student123' },
  { roleKey: 'roleStudent', name: 'Priya Verma', email: 'priya@mealo.edu', password: 'student123' },
  { roleKey: 'roleStaff', name: 'Ramesh Kumar', email: 'staff@mealo.edu', password: 'staff123' },
  { roleKey: 'roleAdmin', name: 'Meera Deshmukh', email: 'admin@mealo.edu', password: 'admin123' },
];

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const { login } = useAuth();
  const { t } = useLanguage();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage(t('errorMissingCredentials'));
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage(t('errorInvalidEmail'));
      return;
    }

    setIsSubmitting(true);
    try {
      const signedInUser = await login(trimmedEmail, password);
      onLoginSuccess(signedInUser);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.code === 'invalid_credentials') {
        setErrorMessage(t('errorInvalidCredentials'));
      } else if (apiErr.code === 'invalid_email') {
        setErrorMessage(t('errorInvalidEmail'));
      } else if (apiErr.code === 'missing_credentials') {
        setErrorMessage(t('errorMissingCredentials'));
      } else if (apiErr.status === undefined) {
        setErrorMessage(t('errorNetwork'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  function fillDemoAccount(account: DemoAccount) {
    setEmail(account.email);
    setPassword(account.password);
    setErrorMessage(null);
  }

  return (
    <div className="min-h-screen flex flex-col mealo-paper-surface text-[#1B243B]">
      {/* Top Bar */}
      <header className="h-14 bg-white/95 backdrop-blur-sm border-b border-[#E4DDD0] px-4 sm:px-6 flex items-center justify-between gap-4">
        <span className="font-script text-3xl leading-none font-bold tracking-tight text-[#17378C] whitespace-nowrap shrink-0">
          {t('appName')}
        </span>
        <LanguageSwitch />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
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

            <div className="border-t border-white/15 pt-4 flex items-center justify-between gap-2 text-xs text-white/80">
              <span>{t('howItWorksStep1')}</span>
              <span aria-hidden="true">·</span>
              <span>{t('howItWorksStep2')}</span>
              <span aria-hidden="true">·</span>
              <span>{t('howItWorksStep3')}</span>
            </div>
          </aside>

          {/* Right Sign-In & Prototype Accounts */}
          <div className="lg:col-span-7 flex flex-col gap-5 justify-between">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 shadow-[0_2px_10px_rgba(23,55,140,0.05)]">
              <h1 className="text-2xl font-bold text-[#17378C] mb-1.5 text-balance">{t('loginTitle')}</h1>
              <p className="text-sm text-[#5A6275] mb-6">{t('loginHelper')}</p>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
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
                    className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
                    {t('passwordLabel')}
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('passwordPlaceholder')}
                    className="w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]"
                  />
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
            </section>

            {/* Prototype Demo Accounts */}
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <h2 className="text-sm font-bold text-[#17378C]">{t('demoHeading')}</h2>
                <p className="text-xs text-[#5A6275]">{t('demoNote')}</p>
              </div>

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {DEMO_ACCOUNTS.map((account) => (
                  <li
                    key={account.email}
                    className="p-3 rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#1B243B] truncate">
                        {t(account.roleKey)}
                        <span className="text-[#5A6275] font-medium"> · {account.name}</span>
                      </div>
                      <div className="text-[11px] text-[#5A6275] tabular-nums truncate mt-0.5">
                        {account.email} / {account.password}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fillDemoAccount(account)}
                      className="min-h-[38px] px-3 py-1.5 rounded-full border border-[#17378C]/25 bg-white hover:bg-[#17378C] hover:text-white text-xs font-semibold text-[#17378C] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('demoUseAccount')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
