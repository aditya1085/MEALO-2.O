// AI-assisted draft - reviewed by team
// Root SPA router enforcing role-based paths and redirecting unauthenticated visitors to login.

import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import type { AuthUser, UserRole } from './lib/api';
import { AdminHome } from './pages/AdminHome';
import { ForbiddenView } from './pages/ForbiddenView';
import { LoginPage } from './pages/LoginPage';
import { StaffHome } from './pages/StaffHome';
import { StudentHome } from './pages/StudentHome';

function getRolePath(role: UserRole): string {
  return `/${role}`;
}

function RouterView() {
  const { user, logout } = useAuth();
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
  }, [user, pathname, navigate]);

  function handleLoginSuccess(signedInUser: AuthUser) {
    navigate(getRolePath(signedInUser.role), true);
  }

  function handleLogout() {
    logout();
    navigate('/login', true);
  }

  if (!user) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  const expectedPath = getRolePath(user.role);

  // Block accessing another role's path on the client as well as on the server.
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
    <LanguageProvider>
      <AuthProvider>
        <RouterView />
      </AuthProvider>
    </LanguageProvider>
  );
}
