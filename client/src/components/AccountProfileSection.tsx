// Dedicated Account Profile & App Install section for all roles (Student, Staff, Waste Collector, Admin).

import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Save,
  Smartphone,
  UserCircle2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { Language } from '../i18n';
import { normalizeAccountPhoneInput } from '../lib/firestoreApi';
import type { CanteenLocation, WasteCollectorProfile } from '../lib/types';
import { registerCollectorSelfProfile } from '../lib/wasteClient';
import { PWAInstallButton } from './PWAInstallButton';
import { WasteZoneSelect } from './WasteZoneSelect';

const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;

interface AccountProfileSectionProps {
  collectorProfile?: WasteCollectorProfile | null;
  canteens?: CanteenLocation[];
  onCollectorProfileUpdated?: (updated: WasteCollectorProfile) => void;
  onBack?: () => void;
}

export function AccountProfileSection({
  collectorProfile = null,
  canteens,
  onCollectorProfileUpdated,
  onBack,
}: AccountProfileSectionProps) {
  const { user, updateContactDetails, sendPasswordReset, getIdToken } = useAuth();
  const { language, t } = useLanguage();

  const [name, setName] = useState(user?.name ?? '');
  const [campusId, setCampusId] = useState(user?.campus_id ?? '');
  const [whatsappNumber, setWhatsappNumber] = useState(
    user?.whatsapp_number ?? collectorProfile?.phone ?? ''
  );
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(
    user?.preferred_language ?? language
  );
  const [collectorZone, setCollectorZone] = useState(collectorProfile?.zone ?? '');

  const [isSaving, setIsSaving] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setCampusId(user.campus_id ?? '');
    setWhatsappNumber(user.whatsapp_number ?? collectorProfile?.phone ?? '');
    setPreferredLanguage(user.preferred_language);
  }, [user, collectorProfile?.phone]);

  useEffect(() => {
    if (collectorProfile) {
      setCollectorZone(collectorProfile.zone ?? '');
    }
  }, [collectorProfile]);

  if (!user) return null;

  const isStaff = user.role === 'staff';
  const isCollector = user.role === 'waste_collector';

  const roleLabel =
    user.role === 'admin'
      ? t('roleAdmin')
      : user.role === 'staff'
        ? t('roleStaff')
        : user.role === 'waste_collector'
          ? t('roleWasteCollector')
          : t('roleStudent');

  const initials = (user.name || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setErrorMessage(null);
    setNoticeMessage(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setErrorMessage(t('errorInvalidName'));
      return;
    }

    const normalizedCampus = campusId.trim().toUpperCase();
    if (!isStaff && normalizedCampus.length > 0 && !CAMPUS_ID_RE.test(normalizedCampus)) {
      setErrorMessage(t('errorInvalidCampusId'));
      return;
    }

    const normalizedPhone = normalizeAccountPhoneInput(whatsappNumber);
    if (normalizedPhone === null) {
      setErrorMessage(t('accountInvalidPhoneError'));
      return;
    }

    setIsSaving(true);
    try {
      await updateContactDetails({
        name: trimmedName,
        ...(isStaff ? {} : { campusId: normalizedCampus }),
        whatsappNumber: normalizedPhone,
        preferredLanguage,
      });

      if (isCollector) {
        const token = await getIdToken();
        if (token) {
          const res = await registerCollectorSelfProfile(token, {
            name: trimmedName,
            phone: normalizedPhone,
            zone: collectorZone.trim(),
            mode: 'edit',
          });
          onCollectorProfileUpdated?.(res.collector);
        }
      }

      setWhatsappNumber(normalizedPhone);
      setNoticeMessage(t('accountSavedNotice'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'invalid_phone_number') {
        setErrorMessage(t('accountInvalidPhoneError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSendPasswordReset() {
    if (!user?.email) return;
    setErrorMessage(null);
    setResetNotice(null);
    setIsSendingReset(true);
    try {
      await sendPasswordReset(user.email);
      setResetNotice(t('accountPasswordResetSent'));
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSendingReset(false);
    }
  }

  const inputClass =
    'w-full min-h-[46px] px-4 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:bg-white focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]';

  return (
    <div className="mealo-page-fade max-w-3xl mx-auto space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('accountTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('accountHelper')}</p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('accountBackToDashboard')}</span>
          </button>
        )}
      </div>

      {/* Account Identity Summary Card */}
      <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_2px_10px_rgba(23,55,140,0.04)]">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-2xl bg-[#17378C] text-white font-bold text-lg flex items-center justify-center shrink-0">
            {initials || <UserCircle2 className="w-7 h-7" aria-hidden="true" />}
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg font-bold text-[#1B243B] truncate">{user.name}</h2>
            <p className="text-xs text-[#5A6275] inline-flex items-center gap-1.5 break-all">
              <Mail className="w-3.5 h-3.5 shrink-0 text-[#17378C]" aria-hidden="true" />
              <span>{user.email}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
              <span className="font-bold text-[#17378C] bg-[#E9EFFB] px-2.5 py-0.5 rounded-full">
                {roleLabel}
              </span>
              {user.email_verified && (
                <span className="inline-flex items-center gap-1 text-[#1B6B4A] font-semibold">
                  <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('staffStatusVerified')}</span>
                </span>
              )}
              {isStaff && (
                <span
                  className={`font-semibold px-2.5 py-0.5 rounded-full ${
                    user.staff_verified
                      ? 'bg-[#DCF0E6] text-[#1B6B4A]'
                      : 'bg-[#FFF3D6] text-[#9A630A]'
                  }`}
                >
                  {user.staff_verified ? t('staffStatusVerified') : t('staffStatusPending')}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {noticeMessage && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6] text-sm font-semibold text-[#1B6B4A]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{noticeMessage}</span>
        </div>
      )}

      {/* Editable Account Details Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-5 shadow-[0_2px_10px_rgba(23,55,140,0.04)]"
        noValidate
      >
        <h2 className="text-base font-bold text-[#17378C]">{t('accountBasicSectionTitle')}</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="account-name" className="block text-xs font-semibold text-[#5A6275]">
              {t('fullNameLabel')}
            </label>
            <input
              id="account-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('fullNamePlaceholder')}
              className={inputClass}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="account-campus-id" className="block text-xs font-semibold text-[#5A6275]">
              {isStaff ? t('staffLoginIdLabel') : t('campusIdLabel')}
            </label>
            <div className="relative">
              <input
                id="account-campus-id"
                type="text"
                maxLength={32}
                disabled={isStaff}
                value={campusId}
                onChange={(e) => setCampusId(e.target.value.toUpperCase())}
                placeholder={t('campusIdPlaceholder')}
                className={`${inputClass} uppercase tabular-nums ${
                  isStaff ? 'opacity-75 cursor-not-allowed pr-10' : ''
                }`}
              />
              {isStaff && (
                <Lock
                  className="w-4 h-4 text-[#5A6275] absolute right-3.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
              )}
            </div>
            <p className="text-[11px] text-[#5A6275]">
              {isStaff ? t('accountCampusIdStaffLocked') : t('campusIdHint')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="account-phone" className="block text-xs font-semibold text-[#5A6275]">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                <span>{t('accountPhoneLabel')}</span>
              </span>
            </label>
            <input
              id="account-phone"
              type="tel"
              maxLength={20}
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder={t('accountPhonePlaceholder')}
              className={`${inputClass} tabular-nums`}
            />
            <p className="text-[11px] text-[#5A6275]">{t('accountPhoneHint')}</p>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-[#5A6275]">
              {t('accountLanguageLabel')}
            </span>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#FAF7F0] border border-[#E4DDD0]">
              <button
                type="button"
                onClick={() => setPreferredLanguage('en')}
                className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  preferredLanguage === 'en'
                    ? 'bg-[#17378C] text-white'
                    : 'text-[#5A6275] hover:text-[#1B243B]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setPreferredLanguage('hi')}
                className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  preferredLanguage === 'hi'
                    ? 'bg-[#17378C] text-white'
                    : 'text-[#5A6275] hover:text-[#1B243B]'
                }`}
              >
                हिन्दी
              </button>
            </div>
          </div>
        </div>

        {isCollector && (
          <div className="space-y-1.5 pt-1 border-t border-[#E4DDD0]">
            <label
              htmlFor="account-collector-zone"
              className="block text-xs font-semibold text-[#5A6275] pt-2"
            >
              {t('wasteCollectorZoneLabel')}
            </label>
            <WasteZoneSelect
              id="account-collector-zone"
              value={collectorZone}
              onChange={setCollectorZone}
              canteens={canteens}
              accent="green"
            />
            <p className="text-[11px] text-[#5A6275]">{t('accountCollectorZoneNote')}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          <button
            type="submit"
            disabled={isSaving}
            className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{isSaving ? t('accountSavingBtn') : t('accountSaveBtn')}</span>
          </button>
        </div>
      </form>

      {/* Password & Security + Install App Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3 shadow-[0_2px_10px_rgba(23,55,140,0.04)] flex flex-col justify-between">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#17378C] inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('accountSecurityTitle')}</span>
            </h2>
            <p className="text-xs text-[#5A6275] leading-relaxed">{t('accountSecurityHelper')}</p>
            {resetNotice && (
              <p className="text-xs font-semibold text-[#1B6B4A] bg-[#DCF0E6]/70 border border-[#1B6B4A]/25 rounded-xl px-3 py-2">
                {resetNotice}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={isSendingReset || !user.email}
            onClick={() => void handleSendPasswordReset()}
            className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] disabled:opacity-60 text-[#17378C] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('accountSendPasswordResetBtn')}</span>
          </button>
        </section>

        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3 shadow-[0_2px_10px_rgba(23,55,140,0.04)] flex flex-col justify-between">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#17378C] inline-flex items-center gap-2">
              <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('accountAppCardTitle')}</span>
            </h2>
            <p className="text-xs text-[#5A6275] leading-relaxed">{t('accountAppCardHelper')}</p>
          </div>
          <div>
            <PWAInstallButton variant="card" showInstalledBadge />
          </div>
        </section>
      </div>
    </div>
  );
}
