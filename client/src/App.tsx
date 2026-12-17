// Root SPA router enforcing role-based paths, dedicated /admin/login portal, Firebase Auth readiness, and ErrorBoundary protection.

import { Clock3, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import type { UserRole } from './lib/api';
import { AdminHome } from './pages/AdminHome';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { CollectorHome } from './pages/CollectorHome';
import { CollectorLoginPage } from './pages/CollectorLoginPage';
import { ForbiddenView } from './pages/ForbiddenView';
import { LoginPage } from './pages/LoginPage';
import { StaffHome } from './pages/StaffHome';
import { StaffLoginPage } from './pages/StaffLoginPage';
import { StudentHome } from './pages/StudentHome';

const ORDER_NUMBER_QUERY_RE = /^[A-Z0-9-]{2,24}$/;

interface StudentDeepLink {
  tab: 'orders';
  orderNumber?: string;
}

function parseStudentDeepLink(search: string): StudentDeepLink | null {
  try {
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    const rawOrder = params.get('order')?.trim().toUpperCase() ?? '';
    const orderNumber = ORDER_NUMBER_QUERY_RE.test(rawOrder) ? rawOrder : undefined;
    if (tab === 'orders' || orderNumber) {
      return { tab: 'orders', orderNumber };
    }
    return null;
  } catch {
    return null;
  }
}

function getRolePath(role: UserRole): string {
  return `/${role}`;
}

function StaffVerificationGate({ onLogout }: { onLogout: () => void }) {
  const { user, refreshProfile } = useAuth();
  const { t } = useLanguage();
  const [checking, setChecking] = useState(false);
  const [checkNotice, setCheckNotice] = useState<string | null>(null);

  if (!user) return null;

  const isRejected = user.verification_status === 'rejected';

  async function handleCheckStatus() {
    setChecking(true);
    setCheckNotice(null);
    try {
      const updated = await refreshProfile();
      if (!updated || updated.staff_verified !== true) {
        setCheckNotice(
          updated?.verification_status === 'rejected'
            ? t('staffVerificationRejectedBody')
            : t('staffVerificationStillPendingNotice')
        );
      }
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAF7F0] px-4 py-8 text-[#1B243B]">
      <div className="w-full max-w-lg bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 shadow-[0_8px_28px_rgba(23,55,140,0.08)] space-y-5">
        <div className="flex items-start gap-3">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              isRejected
                ? 'bg-[#FDECEC] text-[#C03B2B]'
                : 'bg-[#FFF3D6] text-[#9A630A]'
            }`}
          >
            {isRejected ? (
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Clock3 className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-[#17378C]">
              {isRejected ? t('staffVerificationRejectedTitle') : t('staffVerificationPendingTitle')}
            </h1>
            <p className="text-sm text-[#5A6275] leading-relaxed">
              {isRejected ? t('staffVerificationRejectedBody') : t('staffVerificationPendingBody')}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-4 space-y-1.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#5A6275]">{t('userColName')}</span>
            <span className="font-bold text-[#1B243B]">{user.name}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#5A6275]">{t('staffLoginIdLabel')}</span>
            <span className="font-bold text-[#17378C] tabular-nums">{user.campus_id || '—'}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#5A6275]">{t('emailLabel')}</span>
            <span className="text-xs font-medium text-[#5A6275] break-all">{user.email}</span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E4DDD0]">
            <span className="text-xs font-semibold text-[#5A6275]">{t('userColStatus')}</span>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                isRejected ? 'bg-[#FDECEC] text-[#C03B2B]' : 'bg-[#FFF3D6] text-[#9A630A]'
              }`}
            >
              {isRejected ? t('staffStatusRejected') : t('staffStatusPending')}
            </span>
          </div>
        </div>

        {checkNotice && (
          <p className="text-xs font-medium text-[#9A630A] bg-[#FFF9ED] border border-[#E5A11E]/40 rounded-2xl px-3.5 py-2.5">
            {checkNotice}
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheckStatus()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t('staffCheckVerificationBtn')}</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="min-h-[46px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-[#1B243B] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>{t('logout')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function RouterView() {
  const { user, authReady, logout } = useAuth();
  const { t } = useLanguage();
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [adminInitialTab, setAdminInitialTab] = useState<'overview' | 'payments'>('overview');
  const [studentDeepLink, setStudentDeepLink] = useState<StudentDeepLink | null>(() =>
    parseStudentDeepLink(window.location.search)
  );

  const navigate = useCallback((nextPath: string, replace = false) => {
    if (window.location.pathname !== nextPath) {
      if (replace) {
        window.history.replaceState(null, '', nextPath);
      } else {
        window.history.pushState(null, '', nextPath);
      }
    }
    setPathname(nextPath);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
      const parsed = parseStudentDeepLink(window.location.search);
      if (parsed) {
        setStudentDeepLink(parsed);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Keep URL aligned with authentication state so wrong paths never stick.
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      if (pathname === '/admin' || pathname === '/admin/') {
        navigate('/admin/login', true);
        return;
      }
      if (pathname === '/staff' || pathname === '/staff/') {
        navigate('/staff/login', true);
        return;
      }
      if (
        pathname === '/waste_collector' ||
        pathname === '/waste_collector/' ||
        pathname === '/collector' ||
        pathname === '/collector/'
      ) {
        navigate('/collector/login', true);
        return;
      }
      if (
        pathname !== '/login' &&
        pathname !== '/' &&
        pathname !== '/admin/login' &&
        pathname !== '/staff/login' &&
        pathname !== '/collector/login'
      ) {
        navigate('/login', true);
      }
      return;
    }

    const expectedPath = getRolePath(user.role);
    if (pathname === '/admin/login') {
      if (user.role === 'admin') {
        setAdminInitialTab('payments');
        navigate('/admin', true);
      }
      return;
    }
    if (pathname === '/staff/login') {
      if (user.role === 'staff') {
        navigate('/staff', true);
      }
      return;
    }
    if (pathname === '/collector/login') {
      if (user.role === 'waste_collector') {
        navigate('/waste_collector', true);
      }
      return;
    }
    if (pathname === '/' || pathname === '/login') {
      navigate(expectedPath, true);
    }
  }, [authReady, user, pathname, navigate]);

  const handleClearTrackedOrder = useCallback(() => {
    setStudentDeepLink(null);
    if (window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  function handleLogout(redirectPath = '/login') {
    void logout().then(() => {
      setAdminInitialTab('overview');
      setStudentDeepLink(null);
      navigate(redirectPath, true);
    });
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F2E8] text-[#17378C]">
        <div className="text-center space-y-2">
          <p className="font-script text-4xl font-bold">{t('appName')}</p>
          <p className="text-sm text-[#5A6275]">{t('loading')}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    if (pathname === '/admin/login') {
      return (
        <AdminLoginPage
          onBackToStudentLogin={() => navigate('/login')}
          onContinueToRole={(role) => navigate(getRolePath(role), true)}
        />
      );
    }
    if (pathname === '/staff/login') {
      return (
        <StaffLoginPage
          onBackToMainLogin={() => navigate('/login')}
          onContinueOwnPortal={() => navigate('/login')}
        />
      );
    }
    if (pathname === '/collector/login') {
      return (
        <CollectorLoginPage
          onBackToMainLogin={() => navigate('/login')}
          onContinueOwnPortal={() => navigate('/login')}
        />
      );
    }
    return (
      <LoginPage
        onOpenAdminLogin={() => navigate('/admin/login')}
        onOpenCollectorLogin={() => navigate('/collector/login')}
        onOpenStaffLogin={() => navigate('/staff/login')}
      />
    );
  }

  // Non-admin user visiting /admin/login sees clear Administrator Access Required screen.
  if (pathname === '/admin/login' && user.role !== 'admin') {
    return (
      <AdminLoginPage
        onBackToStudentLogin={() => navigate(getRolePath(user.role), true)}
        onContinueToRole={(role) => navigate(getRolePath(role), true)}
      />
    );
  }

  // Non-staff user visiting /staff/login sees clear Shop Staff Account Required screen.
  if (pathname === '/staff/login' && user.role !== 'staff') {
    return (
      <StaffLoginPage
        onBackToMainLogin={() => navigate(getRolePath(user.role), true)}
        onContinueOwnPortal={() => navigate(getRolePath(user.role), true)}
      />
    );
  }

  // Non-collector user visiting /collector/login sees clear Waste Collector Account Required screen.
  if (pathname === '/collector/login' && user.role !== 'waste_collector') {
    return (
      <CollectorLoginPage
        onBackToMainLogin={() => navigate(getRolePath(user.role), true)}
        onContinueOwnPortal={() => navigate(getRolePath(user.role), true)}
      />
    );
  }

  const expectedPath = getRolePath(user.role);

  // Block accessing another role's path on the client as well as in Firestore & backend RBAC.
  if (
    (pathname === '/student' ||
      pathname === '/staff' ||
      pathname === '/admin' ||
      pathname === '/waste_collector') &&
    pathname !== expectedPath
  ) {
    return (
      <ForbiddenView
        onGoHome={() => navigate(expectedPath, true)}
        onLogout={() => handleLogout('/login')}
      />
    );
  }

  if (user.role === 'student') {
    return (
      <StudentHome
        initialTab={studentDeepLink?.tab}
        trackedOrderNumber={studentDeepLink?.orderNumber ?? null}
        onClearTrackedOrder={handleClearTrackedOrder}
        onLogout={() => handleLogout('/login')}
      />
    );
  }
  if (user.role === 'staff') {
    if (user.staff_verified !== true) {
      return <StaffVerificationGate onLogout={() => handleLogout('/staff/login')} />;
    }
    return <StaffHome onLogout={() => handleLogout('/staff/login')} />;
  }
  if (user.role === 'waste_collector') {
    return <CollectorHome onLogout={() => handleLogout('/collector/login')} />;
  }
  return (
    <AdminHome
      initialTab={adminInitialTab}
      onLogout={() => handleLogout('/admin/login')}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <OfflineIndicator />
          <RouterView />
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
