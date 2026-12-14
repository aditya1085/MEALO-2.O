// Canteen Staff Waste Management dashboard: private canteen-scoped waste collection requests, photo proof, status tracking, notifications, plus legacy dish waste log.

import {
  AlertCircle,
  Bell,
  Building2,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Image as ImageIcon,
  MapPin,
  Phone,
  RefreshCw,
  Send,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { TranslationKey } from '../i18n';
import { getTodayIsoDate } from '../lib/firestoreApi';
import type {
  CanteenLocation,
  MenuItem,
  StaffCanteenAssignment,
  WasteCategory,
  WasteManagementRecord,
  WasteNotificationItem,
  WasteReason,
  WasteRecord,
  WasteRequestStatus,
  WasteUnit,
} from '../lib/types';
import {
  assignStaffCanteen,
  fetchStaffWasteOverview,
  fetchWasteNotifications,
  markAllWasteNotificationsAsRead,
  submitStaffWasteRequest,
  uploadWastePhoto,
} from '../lib/wasteClient';

interface StaffWasteTabProps {
  items: MenuItem[];
  entries: WasteRecord[];
  isLoading: boolean;
  isSaving: boolean;
  errorMessage: string | null;
  onLogWaste: (payload: { itemId: string; quantity: number; reason: WasteReason }) => Promise<boolean>;
}

const WASTE_REASONS: Array<{ value: WasteReason; labelKey: TranslationKey }> = [
  { value: 'unsold', labelKey: 'wasteReasonUnsold' },
  { value: 'overcooked', labelKey: 'wasteReasonOvercooked' },
  { value: 'expired', labelKey: 'wasteReasonExpired' },
  { value: 'spoiled', labelKey: 'wasteReasonSpoiled' },
  { value: 'other', labelKey: 'wasteReasonOther' },
];

export function getWasteReasonLabelKey(reason: WasteReason): TranslationKey {
  const found = WASTE_REASONS.find((entry) => entry.value === reason);
  return found ? found.labelKey : 'wasteReasonOther';
}

const WASTE_CATEGORIES: Array<{ value: WasteCategory; labelKey: TranslationKey; defaultUnit: WasteUnit }> = [
  { value: 'solid', labelKey: 'wasteTypeSolid', defaultUnit: 'kg' },
  { value: 'liquid', labelKey: 'wasteTypeLiquid', defaultUnit: 'liters' },
  { value: 'compostable', labelKey: 'wasteTypeCompostable', defaultUnit: 'kg' },
  { value: 'recyclable', labelKey: 'wasteTypeRecyclable', defaultUnit: 'kg' },
];

function getStatusBadgeStyle(status: WasteRequestStatus): string {
  switch (status) {
    case 'available':
      return 'bg-[#FFF3D6] text-[#9A630A] border-[#E5A11E]/35';
    case 'accepted':
      return 'bg-[#E9EFFB] text-[#17378C] border-[#17378C]/25';
    case 'on_the_way':
      return 'bg-[#E6F4FA] text-[#155E75] border-[#0E7490]/25';
    case 'collected':
      return 'bg-[#DCF0E6] text-[#1B6B4A] border-[#1B6B4A]/30';
    case 'completed':
      return 'bg-[#1B6B4A] text-white border-[#1B6B4A]';
    case 'cancelled':
      return 'bg-[#FDECEC] text-[#C03B2B] border-[#C03B2B]/30';
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StaffWasteTab({
  items,
  entries,
  isLoading,
  isSaving,
  errorMessage,
  onLogWaste,
}: StaffWasteTabProps) {
  const { user, getIdToken } = useAuth();
  const { language, t } = useLanguage();

  const [subTab, setSubTab] = useState<'collection' | 'kitchen'>('collection');

  // Canteen Waste Collection state
  const [assignment, setAssignment] = useState<StaffCanteenAssignment | null>(null);
  const [canteens, setCanteens] = useState<CanteenLocation[]>([]);
  const [records, setRecords] = useState<WasteManagementRecord[]>([]);
  const [notifications, setNotifications] = useState<WasteNotificationItem[]>([]);
  const [isCollectionLoading, setIsCollectionLoading] = useState(true);
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [collectionNotice, setCollectionNotice] = useState<string | null>(null);

  // First-time canteen binding
  const [selectedCanteenId, setSelectedCanteenId] = useState('');
  const [isBindingCanteen, setIsBindingCanteen] = useState(false);

  // New Waste Collection Request Form
  const [wasteType, setWasteType] = useState<WasteCategory>('compostable');
  const [quantity, setQuantity] = useState('5');
  const [unit, setUnit] = useState<WasteUnit>('kg');
  const [pickupLocation, setPickupLocation] = useState('');
  const [pickupDate, setPickupDate] = useState(() => getTodayIsoDate());
  const [scheduledTime, setScheduledTime] = useState('16:00');
  const [description, setDescription] = useState('');
  const [collectionInstructions, setCollectionInstructions] = useState('');
  const [photoPath, setPhotoPath] = useState('');
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Legacy Dish Waste Form state
  const [itemId, setItemId] = useState<string>(items[0]?.id ?? '');
  const [dishQty, setDishQty] = useState('1');
  const [reason, setReason] = useState<WasteReason>('unsold');
  const [savedDishNotice, setSavedDishNotice] = useState(false);

  const effectiveItemId = itemId || items[0]?.id || '';

  const loadCollectionData = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) {
        setIsCollectionLoading(true);
        setCollectionError(null);
      }
      try {
        const token = await getIdToken();
        if (!token) throw new Error('missing_token');
        const [overview, notifData] = await Promise.all([
          fetchStaffWasteOverview(token),
          fetchWasteNotifications(token),
        ]);
        setAssignment(overview.assignment);
        setCanteens(overview.canteens);
        setRecords(overview.records);
        setNotifications(notifData.notifications);

        if (!overview.assignment && overview.canteens.length > 0) {
          setSelectedCanteenId((prev) => prev || overview.canteens[0].id);
        }
        if (overview.assignment) {
          const matched = overview.canteens.find((c) => c.id === overview.assignment?.canteen_id);
          if (matched?.location) {
            setPickupLocation((prev) => prev || matched.location);
          }
        }
      } catch {
        if (!silent) {
          setCollectionError(t('errorGeneric'));
        }
      } finally {
        if (!silent) {
          setIsCollectionLoading(false);
        }
      }
    },
    [user, getIdToken, t]
  );

  useEffect(() => {
    void loadCollectionData(false);
  }, [loadCollectionData]);

  // Silent 10-second live refresh so acceptance & completion updates appear without manual refresh
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        subTab === 'collection' &&
        !isUploadingPhoto &&
        !isSubmittingRequest &&
        !previewPhoto
      ) {
        void loadCollectionData(true);
      }
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [loadCollectionData, subTab, isUploadingPhoto, isSubmittingRequest, previewPhoto]);

  function getWasteTypeLabel(cat: WasteCategory): string {
    switch (cat) {
      case 'solid':
        return t('wasteTypeSolid');
      case 'liquid':
        return t('wasteTypeLiquid');
      case 'compostable':
        return t('wasteTypeCompostable');
      case 'recyclable':
        return t('wasteTypeRecyclable');
    }
  }

  function getStatusLabel(status: WasteRequestStatus): string {
    switch (status) {
      case 'available':
        return t('wasteStatusAvailable');
      case 'accepted':
        return t('wasteStatusAccepted');
      case 'on_the_way':
        return t('wasteStatusOnTheWay');
      case 'collected':
        return t('wasteStatusCollected');
      case 'completed':
        return t('wasteStatusCompleted');
      case 'cancelled':
        return t('wasteStatusCancelled');
    }
  }

  async function handleBindCanteen(e: FormEvent) {
    e.preventDefault();
    if (!selectedCanteenId || !user) return;
    setIsBindingCanteen(true);
    setCollectionError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const res = await assignStaffCanteen(token, {
        canteenId: selectedCanteenId,
        staffName: user.name,
        staffEmail: user.email,
      });
      setAssignment(res.assignment);
      const matched = canteens.find((c) => c.id === res.assignment.canteen_id);
      if (matched?.location) setPickupLocation(matched.location);
      await loadCollectionData(false);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsBindingCanteen(false);
    }
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPhoto(true);
    setCollectionError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const uploadedPath = await uploadWastePhoto(token, file);
      setPhotoPath(uploadedPath);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'image_too_large') {
        setCollectionError(t('imageTooLargeError'));
      } else if (code === 'invalid_image_type') {
        setCollectionError(t('imageTypeError'));
      } else {
        setCollectionError(t('errorGeneric'));
      }
    } finally {
      setIsUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSubmitWasteRequest(e: FormEvent) {
    e.preventDefault();
    if (!user || !assignment) return;
    const numericQty = Number(quantity);
    if (!Number.isFinite(numericQty) || numericQty <= 0) {
      setCollectionError(t('errorGeneric'));
      return;
    }

    setIsSubmittingRequest(true);
    setCollectionError(null);
    setCollectionNotice(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await submitStaffWasteRequest(token, {
        wasteType,
        quantity: numericQty,
        unit,
        description: description.trim(),
        collectionInstructions: collectionInstructions.trim(),
        pickupLocation: pickupLocation.trim(),
        pickupDate,
        scheduledTime,
        photoPath,
        staffName: user.name,
      });
      setRecords((prev) => [record, ...prev]);
      setQuantity('5');
      setDescription('');
      setCollectionInstructions('');
      setPhotoPath('');
      setCollectionNotice(t('wasteRequestCreatedNotice'));
      window.setTimeout(() => setCollectionNotice(null), 5000);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsSubmittingRequest(false);
    }
  }

  async function handleMarkAllRead() {
    const token = await getIdToken();
    if (!token) return;
    await markAllWasteNotificationsAsRead(token).catch(() => {});
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  }

  async function handleDishSubmit(event: FormEvent) {
    event.preventDefault();
    if (!effectiveItemId) return;
    const ok = await onLogWaste({
      itemId: effectiveItemId,
      quantity: Math.max(1, Number(dishQty) || 1),
      reason,
    });
    if (ok) {
      setDishQty('1');
      setSavedDishNotice(true);
      window.setTimeout(() => setSavedDishNotice(false), 3000);
    }
  }

  function getReasonLabel(r: WasteReason): string {
    return t(getWasteReasonLabelKey(r));
  }

  const unreadNotifications = notifications.filter((n) => n.is_read === 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('staffWasteManageTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('staffWasteManageHelper')}</p>
        </div>

        <div className="inline-flex rounded-2xl border border-[#E4DDD0] bg-white p-1">
          <button
            type="button"
            onClick={() => setSubTab('collection')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              subTab === 'collection'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            {t('navAdminWaste')}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('kitchen')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              subTab === 'kitchen'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            {t('staffWasteTitle')}
          </button>
        </div>
      </div>

      {subTab === 'collection' ? (
        <div className="space-y-6">
          {collectionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{collectionError}</span>
            </div>
          )}

          {collectionNotice && (
            <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6] text-sm font-semibold text-[#1B6B4A]">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{collectionNotice}</span>
            </div>
          )}

          {/* Unread Acceptance & Completion Notifications */}
          {unreadNotifications.length > 0 && (
            <section className="bg-[#FFF9ED] border border-[#E5A11E]/40 rounded-3xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-[#9A630A]">
                  <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {t('wasteNotificationsHeading')} ({unreadNotifications.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="text-xs font-semibold text-[#17378C] hover:underline cursor-pointer"
                >
                  {t('wasteMarkAllRead')}
                </button>
              </div>
              <div className="space-y-2">
                {unreadNotifications.slice(0, 4).map((notif) => (
                  <div
                    key={notif.id}
                    className="bg-white border border-[#E4DDD0] rounded-2xl px-3.5 py-2.5 text-xs"
                  >
                    <p className="font-bold text-[#1B243B]">{notif.title}</p>
                    <p className="text-[#5A6275] mt-0.5">{notif.message}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {isCollectionLoading ? (
            <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
              {t('loading')}
            </div>
          ) : !assignment ? (
            /* First-time Canteen Binding for Private Scope */
            <form
              onSubmit={handleBindCanteen}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-6 space-y-4 max-w-xl"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#E9EFFB] text-[#17378C] flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[#17378C]">{t('staffSelectCanteenTitle')}</h2>
                  <p className="text-sm text-[#5A6275] mt-1">{t('staffSelectCanteenHelper')}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="staff-canteen-select"
                  className="block text-xs font-semibold text-[#5A6275]"
                >
                  {t('staffBoundCanteenLabel')}
                </label>
                <select
                  id="staff-canteen-select"
                  value={selectedCanteenId}
                  onChange={(e) => setSelectedCanteenId(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                >
                  {canteens.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.location ? `— ${c.location}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={isBindingCanteen || !selectedCanteenId}
                className="min-h-[46px] px-6 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>{isBindingCanteen ? t('staffBindingCanteen') : t('staffBindCanteenButton')}</span>
              </button>
            </form>
          ) : (
            <>
              {/* Active Private Canteen Banner */}
              <div className="bg-white border border-[#E4DDD0] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold text-[#1B243B]">
                      {t('staffBoundCanteenLabel')}:{' '}
                      <span className="text-[#17378C]">{assignment.canteen_name}</span>
                    </p>
                    <p className="text-xs text-[#5A6275]">{t('staffPrivateScopeNote')}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadCollectionData(false)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('adminWasteRefresh')}</span>
                </button>
              </div>

              {/* Submit Waste Collection Request Form */}
              <form
                onSubmit={handleSubmitWasteRequest}
                className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
              >
                <h2 className="text-base font-bold text-[#17378C]">{t('staffWasteFormTitle')}</h2>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="wm-type" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteTypeLabel')}
                    </label>
                    <select
                      id="wm-type"
                      value={wasteType}
                      onChange={(e) => {
                        const next = e.target.value as WasteCategory;
                        setWasteType(next);
                        const cfg = WASTE_CATEGORIES.find((c) => c.value === next);
                        if (cfg) setUnit(cfg.defaultUnit);
                      }}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                    >
                      {WASTE_CATEGORIES.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                          {t(cat.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wm-qty" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteQuantityLabel')}
                    </label>
                    <input
                      id="wm-qty"
                      type="number"
                      min={0.1}
                      max={10000}
                      step="0.1"
                      required
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wm-unit" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteUnitLabel')}
                    </label>
                    <select
                      id="wm-unit"
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as WasteUnit)}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                    >
                      <option value="kg">{t('wasteUnitKg')}</option>
                      <option value="liters">{t('wasteUnitLiters')}</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5 sm:col-span-1">
                    <label htmlFor="wm-location" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteLocationLabel')}
                    </label>
                    <input
                      id="wm-location"
                      type="text"
                      required
                      minLength={2}
                      maxLength={140}
                      value={pickupLocation}
                      onChange={(e) => setPickupLocation(e.target.value)}
                      placeholder={t('wasteLocationPlaceholder')}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wm-pdate" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wastePickupDateLabel')}
                    </label>
                    <input
                      id="wm-pdate"
                      type="date"
                      value={pickupDate}
                      onChange={(e) => setPickupDate(e.target.value)}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wm-ptime" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wastePickupTimeLabel')}
                    </label>
                    <input
                      id="wm-ptime"
                      type="time"
                      value={scheduledTime}
                      onChange={(e) => setScheduledTime(e.target.value)}
                      className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="wm-desc" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteDescriptionLabel')}
                    </label>
                    <textarea
                      id="wm-desc"
                      rows={2}
                      maxLength={500}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={t('wasteDescriptionPlaceholder')}
                      className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="wm-instructions" className="block text-xs font-semibold text-[#5A6275]">
                      {t('wasteInstructionsLabel')}
                    </label>
                    <textarea
                      id="wm-instructions"
                      rows={2}
                      maxLength={500}
                      value={collectionInstructions}
                      onChange={(e) => setCollectionInstructions(e.target.value)}
                      placeholder={t('wasteInstructionsPlaceholder')}
                      className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="wm-photo" className="block text-xs font-semibold text-[#5A6275]">
                    {t('wastePhotoLabel')}
                  </label>
                  <div className="flex items-center gap-2.5">
                    <input
                      ref={fileInputRef}
                      id="wm-photo"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handlePhotoChange(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={isUploadingPhoto}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[46px] px-4 py-2 rounded-xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <Camera className="w-4 h-4" aria-hidden="true" />
                      <span>{isUploadingPhoto ? t('wasteUploadingPhoto') : t('wasteUploadPhotoBtn')}</span>
                    </button>
                    {photoPath && (
                      <div className="flex items-center gap-2">
                        <img
                          src={photoPath}
                          alt="Uploaded waste"
                          className="w-11 h-11 rounded-xl object-cover border border-[#E4DDD0]"
                        />
                        <button
                          type="button"
                          onClick={() => setPhotoPath('')}
                          className="text-xs font-semibold text-[#C03B2B] hover:underline cursor-pointer"
                        >
                          {t('cancel')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingRequest || isUploadingPhoto}
                  className="min-h-[48px] px-6 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isSubmittingRequest ? t('wasteSubmittingRequest') : t('wasteSubmitRequestBtn')}
                  </span>
                </button>
              </form>

              {/* My Canteen Waste History */}
              <section className="space-y-3">
                <h2 className="text-base font-bold text-[#17378C] flex items-center gap-2">
                  <ClipboardList className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {t('staffWasteHistoryTitle')} ({records.length})
                  </span>
                </h2>

                {records.length === 0 ? (
                  <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 text-center text-sm text-[#5A6275]">
                    {t('staffWasteHistoryEmpty')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {records.map((rec) => (
                      <article
                        key={rec.id}
                        className="bg-white border border-[#E4DDD0] rounded-2xl p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-[#17378C] tabular-nums">
                                {rec.request_code}
                              </span>
                              <span className="text-xs font-semibold text-[#5A6275]">
                                · {getWasteTypeLabel(rec.waste_type)}
                              </span>
                              <span className="text-xs text-[#5A6275] tabular-nums">
                                · {rec.record_date}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-[#1B243B] mt-1 tabular-nums">
                              {rec.quantity} {rec.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg')}
                              {rec.collected_quantity !== null && (
                                <span className="ml-2 text-xs font-semibold text-[#1B6B4A]">
                                  ({t('collectorCollectedQtyLabel')}: {rec.collected_quantity}{' '}
                                  {rec.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg')})
                                </span>
                              )}
                            </p>
                          </div>

                          <span
                            className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeStyle(
                              rec.status
                            )}`}
                          >
                            {getStatusLabel(rec.status)}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-[#5A6275]">
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                            {rec.pickup_location}
                          </span>
                          {(rec.pickup_date || rec.scheduled_time) && (
                            <span className="inline-flex items-center gap-1.5 tabular-nums">
                              <CalendarClock className="w-3.5 h-3.5 text-[#B77911]" aria-hidden="true" />
                              {rec.pickup_date || rec.record_date}
                              {rec.scheduled_time ? ` · ${rec.scheduled_time}` : ''}
                            </span>
                          )}
                          {rec.collector_name && (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#1B6B4A]">
                              <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                              {rec.collector_name}
                              {rec.collector_zone ? ` (${rec.collector_zone})` : ''}
                            </span>
                          )}
                          {rec.collector_phone && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Phone className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                              {rec.collector_phone}
                            </span>
                          )}
                          {rec.accepted_at && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                              {t('adminAcceptedAtLabel')}: {formatDateTime(rec.accepted_at)}
                            </span>
                          )}
                        </div>

                        {rec.description && (
                          <p className="text-xs text-[#1B243B] bg-[#FAF7F0] rounded-xl px-3 py-2">
                            {rec.description}
                          </p>
                        )}

                        {rec.collection_instructions && (
                          <p className="text-xs text-[#1B243B] bg-[#E9EFFB]/60 border border-[#17378C]/15 rounded-xl px-3 py-2 flex items-start gap-2">
                            <FileText className="w-3.5 h-3.5 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
                            <span>
                              <strong className="text-[#17378C]">{t('wasteInstructionsLabel')}:</strong>{' '}
                              {rec.collection_instructions}
                            </span>
                          </p>
                        )}

                        {rec.collector_remarks && (
                          <p className="text-xs text-[#1B6B4A] bg-[#DCF0E6]/60 rounded-xl px-3 py-2">
                            <strong>{t('collectorRemarksLabel')}:</strong> {rec.collector_remarks}
                          </p>
                        )}

                        {rec.status === 'completed' && rec.verified_by && (
                          <p className="text-xs font-semibold text-[#1B6B4A]">
                            {t('collectorCompletedByAdmin')}: {rec.verified_by}
                            {rec.verified_at ? ` · ${formatDateTime(rec.verified_at)}` : ''}
                          </p>
                        )}

                        {(rec.staff_photo_path || rec.completion_photo_path) && (
                          <div className="flex flex-wrap gap-3 pt-1">
                            {rec.staff_photo_path && (
                              <button
                                type="button"
                                onClick={() => setPreviewPhoto(rec.staff_photo_path)}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer"
                              >
                                <img
                                  src={rec.staff_photo_path}
                                  alt={t('wasteImageLabel')}
                                  className="w-8 h-8 rounded-lg object-cover border border-[#E4DDD0]"
                                />
                                <span className="inline-flex items-center gap-1">
                                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('wasteImageLabel')}</span>
                                </span>
                              </button>
                            )}
                            {rec.completion_photo_path && (
                              <button
                                type="button"
                                onClick={() => setPreviewPhoto(rec.completion_photo_path)}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-2xl border border-[#1B6B4A]/25 bg-[#DCF0E6]/40 hover:bg-[#DCF0E6] text-xs font-semibold text-[#1B6B4A] cursor-pointer"
                              >
                                <img
                                  src={rec.completion_photo_path}
                                  alt={t('collectorProofPhotoLabel')}
                                  className="w-8 h-8 rounded-lg object-cover border border-[#1B6B4A]/20"
                                />
                                <span className="inline-flex items-center gap-1">
                                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('collectorProofPhotoLabel')}</span>
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : (
        /* Preserved Kitchen Dish-Level Food Waste Log */
        <div className="space-y-6">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {savedDishNotice && (
            <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#17378C]/25 bg-[#E9EFFB] text-sm font-semibold text-[#17378C]">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('wasteSavedNotice')}</span>
            </div>
          )}

          <form
            onSubmit={handleDishSubmit}
            className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="waste-item" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteItemLabel')}
                </label>
                <select
                  id="waste-item"
                  value={effectiveItemId}
                  onChange={(e) => setItemId(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {language === 'hi' ? item.name_hi : item.name_en}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="waste-qty" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteQuantityLabel')}
                </label>
                <input
                  id="waste-qty"
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={dishQty}
                  onChange={(e) => setDishQty(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums focus:outline-none focus:bg-white focus:border-[#17378C]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#5A6275]">{t('wasteReasonLabel')}</span>
              <div className="flex flex-wrap gap-2">
                {WASTE_REASONS.map((entry) => {
                  const active = reason === entry.value;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      onClick={() => setReason(entry.value)}
                      className={`min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#17378C] text-white border-[#17378C]'
                          : 'bg-[#FAF7F0] text-[#1B243B] border-[#E4DDD0] hover:bg-[#E9EFFB]'
                      }`}
                    >
                      {t(entry.labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={isSaving || !effectiveItemId}
              className="min-h-[48px] px-6 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>{isSaving ? t('wasteSaving') : t('wasteSaveButton')}</span>
            </button>
          </form>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-[#17378C]">{t('wasteListHeading')}</h2>
            {isLoading ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
                {t('loading')}
              </div>
            ) : entries.length === 0 ? (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 text-center text-sm text-[#5A6275]">
                {t('wasteListEmpty')}
              </div>
            ) : (
              <div className="bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
                {entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-[#1B243B]">
                        {language === 'hi' ? entry.name_hi : entry.name_en}
                      </p>
                      <p className="text-xs text-[#5A6275]">
                        {getReasonLabel(entry.reason)}
                        {entry.logged_by_name ? ` · ${entry.logged_by_name}` : ''}
                      </p>
                    </div>
                    <span className="font-bold text-[#17378C] tabular-nums">× {entry.quantity}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="relative max-w-xl w-full bg-white rounded-3xl p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewPhoto(null)}
              aria-label={t('cancel')}
              className="absolute top-5 right-5 w-9 h-9 rounded-full bg-white/90 text-[#1B243B] flex items-center justify-center shadow cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <img
              src={previewPhoto}
              alt="Waste record photo"
              className="w-full max-h-[75vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
