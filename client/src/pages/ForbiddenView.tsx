// AI-assisted draft - reviewed by team
// Shown when a signed-in user tries to open a route reserved for another role.

import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

interface ForbiddenViewProps {
  onGoHome: () => void;
  onLogout: () => void;
}

export function ForbiddenView({ onGoHome, onLogout }: ForbiddenViewProps) {
  const { user } = useAuth();
  const { t } = useLanguage();

  return (
    <AppShell
      navItems={[]}
      activeTab=""
      onTabChange={() => {}}
      onLogout={onLogout}
      variant={user?.role === 'admin' ? 'desktop-sidebar' : 'mobile-first'}
    >
      <div className="max-w-lg mx-auto mt-8 bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8">
        <div className="flex items-start gap-3 mb-5">
          <ShieldAlert className="w-6 h-6 text-[#C03B2B] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h1 className="text-xl font-bold text-[#1B243B]">{t('forbiddenTitle')}</h1>
            <p className="text-sm text-[#5A6275] mt-1">{t('forbiddenHelper')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onGoHome}
          className="min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>{t('backToMyHome')}</span>
        </button>
      </div>
    </AppShell>
  );
}
