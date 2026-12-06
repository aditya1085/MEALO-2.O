// AI-assisted draft - reviewed by team
// Admin users page: lists all canteen accounts and updates user roles cleanly.

import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser, UserRole } from '../lib/api';

interface AdminUsersTabProps {
  users: AuthUser[];
  isLoading: boolean;
  errorMessage: string | null;
  onChangeUserRole: (userId: number, role: UserRole) => Promise<boolean>;
}

export function AdminUsersTab({
  users,
  isLoading,
  errorMessage,
  onChangeUserRole,
}: AdminUsersTabProps) {
  const { user: currentUser } = useAuth();
  const { t } = useLanguage();
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  async function handleRoleChange(userId: number, nextRole: UserRole) {
    setUpdatingId(userId);
    try {
      const ok = await onChangeUserRole(userId, nextRole);
      if (ok) {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 3000);
      }
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('adminUsersTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('adminUsersHelper')}</p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {savedNotice && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#17378C]/25 bg-[#E9EFFB] text-sm font-semibold text-[#17378C]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('adminRoleUpdated')}</span>
        </div>
      )}

      <div className="bg-white border border-[#E4DDD0] rounded-3xl overflow-hidden">
        {isLoading && users.length === 0 ? (
          <div className="p-6 text-sm text-[#5A6275]">{t('loading')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E4DDD0] bg-[#FAF7F0] text-xs font-bold text-[#5A6275]">
                  <th className="py-3 px-4">{t('userColName')}</th>
                  <th className="py-3 px-4">{t('userColEmail')}</th>
                  <th className="py-3 px-4">{t('userColLanguage')}</th>
                  <th className="py-3 px-4">{t('userColRole')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DDD0]">
                {users.map((entry) => {
                  const isSelf = currentUser?.id === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-[#FAF7F0]/70">
                      <td className="py-3 px-4 font-semibold text-[#1B243B]">
                        {entry.name}
                        {isSelf && (
                          <span className="ml-2 text-xs font-normal text-[#5A6275]">
                            ({t('adminSelfRoleNote')})
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#5A6275] tabular-nums">{entry.email}</td>
                      <td className="py-3 px-4 text-[#5A6275]">
                        {entry.preferred_language === 'hi' ? t('languageHindi') : t('languageEnglish')}
                      </td>
                      <td className="py-3 px-4">
                        <select
                          aria-label={`${entry.name} ${t('userColRole')}`}
                          value={entry.role}
                          disabled={isSelf || updatingId === entry.id}
                          onChange={(e) => void handleRoleChange(entry.id, e.target.value as UserRole)}
                          className="min-h-[38px] px-3 py-1 text-sm font-semibold bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] disabled:opacity-60 focus:outline-none focus:bg-white focus:border-[#17378C]"
                        >
                          <option value="student">{t('roleStudent')}</option>
                          <option value="staff">{t('roleStaff')}</option>
                          <option value="admin">{t('roleAdmin')}</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
