// AI-assisted draft - reviewed by team
// Shared application chrome: 3-zone top bar, desktop sidebar for Admin, and floating mobile tap bar for Student & Staff.

import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { LanguageSwitch } from './LanguageSwitch';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  bumpKey?: number;
}

interface AppShellProps {
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  onLogout: () => void;
  variant: 'mobile-first' | 'desktop-sidebar';
  children: ReactNode;
}

export function AppShell({
  navItems,
  activeTab,
  onTabChange,
  onLogout,
  variant,
  children,
}: AppShellProps) {
  const { user } = useAuth();
  const { t } = useLanguage();

  const isStaff = user?.role === 'staff';
  const showBottomNav = variant === 'mobile-first' && navItems.length > 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F2E8] text-[#1B243B]">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-[#E4DDD0] px-4 sm:px-6 flex items-center justify-between gap-6">
        {/* Zone 1: Brand Wordmark */}
        <span className="font-script text-3xl leading-none font-bold tracking-tight text-[#17378C] whitespace-nowrap shrink-0">
          {t('appName')}
        </span>

        {/* Zone 2: Single-line navigation links */}
        {variant === 'mobile-first' && navItems.length > 0 && (
          <nav className="hidden md:flex items-center gap-6" aria-label={t('appName')}>
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`inline-flex items-center gap-2 py-1.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#17378C] text-[#17378C]'
                      : 'border-transparent text-[#5A6275] hover:text-[#1B243B]'
                  }`}
                >
                  <span
                    key={item.bumpKey ?? 0}
                    className={`inline-flex items-center gap-2 ${item.bumpKey ? 'mealo-cart-bump' : ''}`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Zone 3: Language & Logout action */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <LanguageSwitch />
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-full border border-[#E4DDD0] bg-white text-[#C03B2B] hover:bg-[#FAF7F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('logout')}</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      {variant === 'desktop-sidebar' ? (
        <div className="flex-1 flex flex-col lg:flex-row max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 gap-6">
          <aside className="lg:w-60 shrink-0">
            <nav className="bg-white border border-[#E4DDD0] rounded-2xl p-2 flex lg:flex-col gap-1 overflow-x-auto">
              {navItems.map((item) => {
                const active = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#17378C] text-white'
                        : 'text-[#1B243B] hover:bg-[#E9EFFB]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            {user && (
              <div className="mt-4 px-3 py-2 text-xs text-[#5A6275]">
                <span>{t('signedInAs')} </span>
                <span className="font-semibold text-[#1B243B]">{user.name}</span>
              </div>
            )}
          </aside>
          <main className="flex-1 min-w-0">{children}</main>
        </div>
      ) : (
        <main className={`flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 ${showBottomNav ? 'pb-24 md:pb-8' : ''}`}>
          {children}
        </main>
      )}

      {/* Mobile Floating Tap Bar (compact height within 15% sticky budget) */}
      {showBottomNav && (
        <nav
          aria-label={t('appName')}
          className="md:hidden fixed bottom-2.5 left-3 right-3 z-40 rounded-full bg-white/95 backdrop-blur-md border border-[#E4DDD0] shadow-[0_8px_24px_rgba(23,55,140,0.12)] px-1.5 py-1.5"
        >
          <div
            className="grid gap-1"
            style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
          >
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-full font-semibold transition-colors cursor-pointer ${
                    isStaff ? 'min-h-[46px] text-[10px] leading-tight px-1 py-1' : 'min-h-[44px] text-[11px] leading-tight px-2 py-1'
                  } ${
                    active
                      ? 'bg-[#17378C] text-white'
                      : 'text-[#5A6275] hover:bg-[#E9EFFB] hover:text-[#17378C]'
                  }`}
                >
                  <span
                    key={item.bumpKey ?? 0}
                    className={`flex flex-col items-center justify-center gap-0.5 max-w-full ${
                      item.bumpKey ? 'mealo-cart-bump' : ''
                    }`}
                  >
                    {item.icon}
                    <span className="max-w-full text-center truncate">{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
