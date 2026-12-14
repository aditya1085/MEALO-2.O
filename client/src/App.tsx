// Root SPA router enforcing role-based paths, dedicated /admin/login portal, Firebase Auth readiness, and ErrorBoundary protection.

import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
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
      // If signed in as non-admin on /admin/login, stay on AdminLoginPage so it explains role access clearly.
      return;
    }
    if (pathname === '/collector/login') {
      if (user.role === 'waste_collector') {
        navigate('/waste_collector', true);
      }
      // If signed in as non-collector on /collector/login, stay on CollectorLoginPage so it explains role access clearly.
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
    return <StaffHome onLogout={() => handleLogout('/login')} />;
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
          <RouterView />
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
