// Root SPA router enforcing role-based paths, Firebase Auth readiness, and ErrorBoundary protection.

import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import type { UserRole } from './lib/api';
import { AdminHome } from './pages/AdminHome';
import { ForbiddenView } from './pages/ForbiddenView';
import { LoginPage } from './pages/LoginPage';
import { StaffHome } from './pages/StaffHome';
import { StudentHome } from './pages/StudentHome';

function getRolePath(role: UserRole): string {
  return `/${role}`;
}

function RouterView() {
  const { user, authReady, logout } = useAuth();
  const { t } = useLanguage();
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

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
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Keep URL aligned with authentication state so wrong paths never stick.
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      if (pathname !== '/login' && pathname !== '/') {
        navigate('/login', true);
      }
      return;
    }

    const expectedPath = getRolePath(user.role);
    if (pathname === '/' || pathname === '/login') {
      navigate(expectedPath, true);
    }
  }, [authReady, user, pathname, navigate]);

  function handleLogout() {
    void logout().then(() => {
      navigate('/login', true);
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
    return <LoginPage />;
  }

  const expectedPath = getRolePath(user.role);

  // Block accessing another role's path on the client as well as in Firestore security rules.
  if (
    (pathname === '/student' || pathname === '/staff' || pathname === '/admin') &&
    pathname !== expectedPath
  ) {
    return (
      <ForbiddenView
        onGoHome={() => navigate(expectedPath, true)}
        onLogout={handleLogout}
      />
    );
  }

  if (user.role === 'student') {
    return <StudentHome onLogout={handleLogout} />;
  }
  if (user.role === 'staff') {
    return <StaffHome onLogout={handleLogout} />;
  }
  return <AdminHome onLogout={handleLogout} />;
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
