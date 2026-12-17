// AI-assisted draft - reviewed by team
// Admin users page: lists all canteen accounts and updates user roles cleanly.

import { AlertCircle, BadgeCheck, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser, UserRole } from '../lib/api';

interface AdminUsersTabProps {
  users: AuthUser[];
  isLoading: boolean;
  errorMessage: string | null;
  onChangeUserRole: (userId: string, role: UserRole) => Promise<boolean>;
  onVerifyStaff?: (userId: string, status: 'verified' | 'rejected') => Promise<boolean>;
}

export function AdminUsersTab({
  users,
  isLoading,
  errorMessage,
  onChangeUserRole,
  onVerifyStaff,
}: AdminUsersTabProps) {
  const { user: currentUser } = useAuth();
  const { t } = useLanguage();
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const staffVerificationQueue = users.filter(
    (entry) => entry.role === 'staff' && entry.staff_verified !== true
  );

  async function handleRoleChange(userId: string, nextRole: UserRole) {
    setUpdatingId(userId);
    try {
      const ok = await onChangeUserRole(userId, nextRole);
      if (ok) {
        setSavedNotice(t('adminRoleUpdated'));
        window.setTimeout(() => setSavedNotice(null), 3000);
      }
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleVerifyStaff(userId: string, status: 'verified' | 'rejected') {
    if (!onVerifyStaff) return;
    setVerifyingId(userId);
    try {
      const ok = await onVerifyStaff(userId, status);
      if (ok) {
        setSavedNotice(
          status === 'verified' ? t('adminStaffVerifiedNotice') : t('adminStaffRejectedNotice')
        );
        window.setTimeout(() => setSavedNotice(null), 3500);
      }
    } finally {
      setVerifyingId(null);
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
          <span>{savedNotice}</span>
        </div>
      )}

      {/* Staff Login ID Verification Requests Panel */}
      {staffVerificationQueue.length > 0 && (
        <section className="bg-[#FFF9ED] border border-[#E5A11E]/50 rounded-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#9A630A] shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-bold text-[#1B243B]">
                  {t('adminStaffVerifyQueueTitle')} ({staffVerificationQueue.length})
                </h2>
                <p className="text-xs text-[#5A6275] mt-0.5">{t('adminStaffVerifyQueueHelper')}</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {staffVerificationQueue.map((entry) => {
              const isBusy = verifyingId === entry.id;
              const isRejected = entry.verification_status === 'rejected';
              return (
                <div
                  key={entry.id}
                  className="bg-white border border-[#E4DDD0] rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-sm text-[#1B243B]">{entry.name}</p>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          isRejected
                            ? 'bg-[#FDECEC] text-[#C03B2B]'
                            : 'bg-[#FFF3D6] text-[#9A630A]'
                        }`}
                      >
                        {isRejected ? t('staffStatusRejected') : t('staffStatusPending')}
                      </span>
                    </div>
                    <p className="text-xs text-[#5A6275] break-all">{entry.email}</p>
                    <p className="text-xs font-semibold text-[#17378C] tabular-nums pt-0.5">
                      {t('staffLoginIdLabel')}: <span className="font-mono">{entry.campus_id || '—'}</span>
                    </p>
                  </div>

                  {onVerifyStaff && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleVerifyStaff(entry.id, 'verified')}
                        className="flex-1 min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('adminApproveStaffBtn')}</span>
                      </button>
                      {!isRejected && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerifyStaff(entry.id, 'rejected')}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#C03B2B]/35 bg-[#FDECEC] hover:bg-[#C03B2B] hover:text-white disabled:opacity-60 text-[#C03B2B] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('adminDeclineStaffBtn')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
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
                  <th className="py-3 px-4">{t('userColCampusId')}</th>
                  <th className="py-3 px-4">{t('userColEmail')}</th>
                  <th className="py-3 px-4">{t('userColStatus')}</th>
                  <th className="py-3 px-4">{t('userColLanguage')}</th>
                  <th className="py-3 px-4">{t('userColRole')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DDD0]">
                {users.map((entry) => {
                  const isSelf = currentUser?.uid === entry.uid;
                  const isEmailVerified = entry.email_verified;
                  const isStaff = entry.role === 'staff';
                  const isStaffVerified = entry.staff_verified === true;
                  const isStaffRejected = isStaff && entry.verification_status === 'rejected';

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
                      <td className="py-3 px-4 font-semibold text-[#17378C] tabular-nums whitespace-nowrap">
                        {entry.campus_id || '—'}
                      </td>
                      <td className="py-3 px-4 text-[#5A6275] tabular-nums">{entry.email}</td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                              isEmailVerified
                                ? 'bg-[#DCF0E6] text-[#1B6B4A]'
                                : 'bg-[#FFF3D6] text-[#B77911]'
                            }`}
                          >
                            {isEmailVerified ? t('userVerified') : t('userPending')}
                          </span>
                          {isStaff && (
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                isStaffVerified
                                  ? 'bg-[#E9EFFB] text-[#17378C]'
                                  : isStaffRejected
                                    ? 'bg-[#FDECEC] text-[#C03B2B]'
                                    : 'bg-[#FFF3D6] text-[#9A630A]'
                              }`}
                            >
                              {isStaffVerified
                                ? t('staffStatusVerified')
                                : isStaffRejected
                                  ? t('staffStatusRejected')
                                  : t('staffStatusPending')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#5A6275]">
                        {entry.preferred_language === 'hi' ? t('languageHindi') : t('languageEnglish')}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`${entry.name} ${t('userColRole')}`}
                            value={entry.role}
                            disabled={isSelf || updatingId === entry.id}
                            onChange={(e) => void handleRoleChange(entry.id, e.target.value as UserRole)}
                            className="min-h-[38px] px-3 py-1 text-sm font-semibold bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] disabled:opacity-60 focus:outline-none focus:bg-white focus:border-[#17378C]"
                          >
                            <option value="student">{t('roleStudent')}</option>
                            <option value="staff">{t('roleStaff')}</option>
                            <option value="waste_collector">{t('roleWasteCollector')}</option>
                            <option value="admin">{t('roleAdmin')}</option>
                          </select>

                          {isStaff && onVerifyStaff && (
                            isStaffVerified ? (
                              <button
                                type="button"
                                disabled={isSelf || verifyingId === entry.id}
                                onClick={() => void handleVerifyStaff(entry.id, 'rejected')}
                                className="min-h-[36px] px-3 py-1 rounded-full border border-[#C03B2B]/30 bg-white hover:bg-[#FDECEC] disabled:opacity-50 text-xs font-semibold text-[#C03B2B] cursor-pointer whitespace-nowrap"
                              >
                                {t('adminRevokeStaffBtn')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isSelf || verifyingId === entry.id}
                                onClick={() => void handleVerifyStaff(entry.id, 'verified')}
                                className="min-h-[36px] px-3 py-1 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-50 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
                              >
                                {t('adminApproveStaffBtn')}
                              </button>
                            )
                          )}
                        </div>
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
