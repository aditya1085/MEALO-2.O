// Admin Waste Management dashboard: publish open waste requests (no manual collector assignment), live status monitoring cards, edit/cancel available requests, collector details & proof review, daily/monthly trends, collector management, and CSV export.

import {
  AlertCircle,
  Ban,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardEdit,
  Clock,
  Download,
  Droplets,
  FileText,
  Gauge,
  Image as ImageIcon,
  Leaf,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Recycle,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sprout,
  Truck,
  Upload,
  UserPlus,
  Utensils,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { AuthUser, UserRole } from '../lib/api';
import { getTodayIsoDate } from '../lib/firestoreApi';
import type {
  CanteenLocation,
  CanteenThresholdSummary,
  DailyFoodWasteLog,
  DishwashingWaterLog,
  FoodWasteLogSource,
  TrayLeftoverLevel,
  TrayReturnRecord,
  WasteAdminAnalytics,
  WasteCategory,
  WasteCollectorProfile,
  WasteManagementRecord,
  WasteNotificationItem,
  WasteRequestStatus,
  WasteUnit,
  WasteUnitTotals,
  WaterWashMethod,
} from '../lib/types';
import {
  cancelAdminWasteRequest,
  completeWasteRecordAdmin,
  createCampusCanteen,
  downloadAdminWasteCsv,
  fetchAdminSustainabilityOverview,
  fetchAdminWasteDashboard,
  fetchAdminWasteRecords,
  fetchWasteNotifications,
  markAllWasteNotificationsAsRead,
  publishAdminWasteRequest,
  saveWasteCollectorAccount,
  submitAdminFoodWasteLog,
  submitAdminWaterLog,
  submitWasteCollectionEntry,
  updateAdminWasteRequest,
  updateWasteCollectorAccount,
  updateWasteThresholdLimit,
  uploadWastePhoto,
  type AdminWasteFilterQuery,
} from '../lib/wasteClient';
import { WasteZoneSelect } from './WasteZoneSelect';

interface AdminWasteTabProps {
  users: AuthUser[];
  onChangeUserRole: (userId: string, role: UserRole) => Promise<boolean>;
}

function formatUnitTotals(totals: WasteUnitTotals): string {
  const parts: string[] = [];
  if (totals.kg > 0 || (totals.kg === 0 && totals.liters === 0)) {
    parts.push(`${totals.kg} kg`);
  }
  if (totals.liters > 0) {
    parts.push(`${totals.liters} L`);
  }
  return parts.join(' · ');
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
    case 'composting':
      return 'bg-[#E8F5E9] text-[#1B6B4A] border-[#1B6B4A]/35';
    case 'delivered_to_garden':
      return 'bg-[#E0F2F1] text-[#0F5E59] border-[#0F5E59]/35';
    case 'completed':
      return 'bg-[#1B6B4A] text-white border-[#1B6B4A]';
    case 'cancelled':
      return 'bg-[#FDECEC] text-[#C03B2B] border-[#C03B2B]/30';
  }
}

export function AdminWasteTab({ users, onChangeUserRole }: AdminWasteTabProps) {
  const { user, getIdToken } = useAuth();
  const { t } = useLanguage();

  const [section, setSection] = useState<'analytics' | 'sustainability' | 'records' | 'collectors'>(
    'analytics'
  );
  const [analytics, setAnalytics] = useState<WasteAdminAnalytics | null>(null);
  const [canteens, setCanteens] = useState<CanteenLocation[]>([]);
  const [collectors, setCollectors] = useState<WasteCollectorProfile[]>([]);
  const [records, setRecords] = useState<WasteManagementRecord[]>([]);
  const [notifications, setNotifications] = useState<WasteNotificationItem[]>([]);
  const [waterLogs, setWaterLogs] = useState<DishwashingWaterLog[]>([]);
  const [foodWasteLogs, setFoodWasteLogs] = useState<DailyFoodWasteLog[]>([]);
  const [trayReturns, setTrayReturns] = useState<TrayReturnRecord[]>([]);
  const [thresholds, setThresholds] = useState<CanteenThresholdSummary[]>([]);
  const [thresholdEdits, setThresholdEdits] = useState<Record<string, string>>({});
  const [savingThresholdCanteenId, setSavingThresholdCanteenId] = useState<string | null>(null);

  // Admin water & food waste recording state
  const [adminLogCanteenId, setAdminLogCanteenId] = useState('');
  const [waterTrays, setWaterTrays] = useState('');
  const [waterLiters, setWaterLiters] = useState('');
  const [waterMethod, setWaterMethod] = useState<WaterWashMethod>('eco_rinse');
  const [waterNotes, setWaterNotes] = useState('');
  const [isSavingWater, setIsSavingWater] = useState(false);

  const [foodSource, setFoodSource] = useState<FoodWasteLogSource>('kitchen_prep');
  const [foodWasteType, setFoodWasteType] = useState<WasteCategory>('compostable');
  const [foodWeightKg, setFoodWeightKg] = useState('');
  const [foodNotes, setFoodNotes] = useState('');
  const [isSavingFoodWaste, setIsSavingFoodWaste] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isRecordsLoading, setIsRecordsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Filters
  const [filterCanteen, setFilterCanteen] = useState('');
  const [filterType, setFilterType] = useState<WasteCategory | ''>('');
  const [filterCollector, setFilterCollector] = useState('');
  const [filterStatus, setFilterStatus] = useState<WasteRequestStatus | ''>('');
  const [filterPeriod, setFilterPeriod] = useState<'all' | 'daily' | 'weekly' | 'monthly'>('all');
  const [filterDate, setFilterDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Action states (no manual collector assignment — only complete & cancel available)
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Photo Lightbox
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  // Register Waste Collector Form
  const [collectorUserId, setCollectorUserId] = useState('');
  const [collectorPhone, setCollectorPhone] = useState('');
  const [collectorZone, setCollectorZone] = useState('');
  const [isSavingCollector, setIsSavingCollector] = useState(false);
  const [togglingCollectorId, setTogglingCollectorId] = useState<string | null>(null);
  const [collectorZoneDrafts, setCollectorZoneDrafts] = useState<Record<string, string>>({});

  // Add Canteen Form
  const [newCanteenName, setNewCanteenName] = useState('');
  const [newCanteenLocation, setNewCanteenLocation] = useState('');
  const [isAddingCanteen, setIsAddingCanteen] = useState(false);

  // Publish / Edit Open Waste Request Modal Form
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [formCanteenId, setFormCanteenId] = useState('');
  const [formWasteType, setFormWasteType] = useState<WasteCategory>('compostable');
  const [formQuantity, setFormQuantity] = useState('');
  const [formUnit, setFormUnit] = useState<WasteUnit>('kg');
  const [formLocation, setFormLocation] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formPickupDate, setFormPickupDate] = useState(() => getTodayIsoDate());
  const [formPickupTime, setFormPickupTime] = useState('16:00');
  const [formPhotoPath, setFormPhotoPath] = useState('');
  const [formLinkUnrequested, setFormLinkUnrequested] = useState(false);
  const [isUploadingWastePhoto, setIsUploadingWastePhoto] = useState(false);
  const [isSavingRequest, setIsSavingRequest] = useState(false);

  // Admin Collection Entry Modal (log actual weight, remarks, photo & optionally complete)
  const [entryRecord, setEntryRecord] = useState<WasteManagementRecord | null>(null);
  const [entryQty, setEntryQty] = useState('');
  const [entryRemarks, setEntryRemarks] = useState('');
  const [entryPhotoPath, setEntryPhotoPath] = useState('');
  const [entryMarkCompleted, setEntryMarkCompleted] = useState(true);
  const [isUploadingEntryPhoto, setIsUploadingEntryPhoto] = useState(false);
  const [isSavingEntry, setIsSavingEntry] = useState(false);

  const activeFilters = useMemo<AdminWasteFilterQuery>(
    () => ({
      canteenId: filterCanteen,
      wasteType: filterType,
      collectorId: filterCollector,
      status: filterStatus,
      period: filterPeriod,
      date: filterDate,
      search: searchTerm,
    }),
    [filterCanteen, filterType, filterCollector, filterStatus, filterPeriod, filterDate, searchTerm]
  );

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) {
        setIsLoading(true);
        setErrorMessage(null);
      }
      try {
        const token = await getIdToken();
        if (!token) throw new Error('missing_token');
        const [dash, notif, sustain] = await Promise.all([
          fetchAdminWasteDashboard(token),
          fetchWasteNotifications(token),
          fetchAdminSustainabilityOverview(token),
        ]);
        setAnalytics(dash.analytics);
        setCanteens(dash.canteens);
        setCollectors(dash.collectors);
        setNotifications(notif.notifications);
        setWaterLogs(sustain.waterLogs);
        setFoodWasteLogs(sustain.foodWasteLogs);
        setTrayReturns(sustain.trayReturns);
        setThresholds(sustain.thresholds);
        setThresholdEdits((prev) => {
          const next = { ...prev };
          for (const th of sustain.thresholds) {
            if (next[th.canteen_id] === undefined) {
              next[th.canteen_id] = String(th.threshold_kg);
            }
          }
          return next;
        });
        setAdminLogCanteenId((prev) => prev || dash.canteens[0]?.id || '');
      } catch {
        if (!silent) {
          setErrorMessage(t('errorGeneric'));
        }
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    },
    [user, getIdToken, t]
  );

  const loadRecords = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) {
        setIsRecordsLoading(true);
      }
      try {
        const token = await getIdToken();
        if (!token) throw new Error('missing_token');
        const res = await fetchAdminWasteRecords(token, activeFilters);
        setRecords(res.records);
      } catch {
        if (!silent) {
          setErrorMessage(t('errorGeneric'));
        }
      } finally {
        if (!silent) {
          setIsRecordsLoading(false);
        }
      }
    },
    [user, getIdToken, activeFilters, t]
  );

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    void loadRecords(false);
  }, [loadRecords]);

  // Silent 10-second live refresh so collector acceptances & collection updates appear automatically
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isPublishModalOpen && !entryRecord && !previewPhoto) {
        void loadDashboard(true);
        void loadRecords(true);
      }
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [loadDashboard, loadRecords, isPublishModalOpen, entryRecord, previewPhoto]);

  const eligibleCollectorUsers = useMemo(
    () => users.filter((u) => u.uid !== user?.uid && u.role !== 'admin'),
    [users, user?.uid]
  );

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
      case 'composting':
        return t('wasteStatusComposting');
      case 'delivered_to_garden':
        return t('wasteStatusDeliveredGarden');
      case 'completed':
        return t('wasteStatusCompleted');
      case 'cancelled':
        return t('wasteStatusCancelled');
    }
  }

  function getWaterMethodLabel(method: WaterWashMethod): string {
    switch (method) {
      case 'eco_rinse':
        return t('waterMethodEcoRinse');
      case 'standard_wash':
        return t('waterMethodStandard');
      case 'recycled_greywater':
        return t('waterMethodRecycled');
    }
  }

  function getFoodWasteSourceLabel(source: FoodWasteLogSource): string {
    switch (source) {
      case 'returned_trays':
        return t('foodWasteSourceTrays');
      case 'kitchen_prep':
        return t('foodWasteSourcePrep');
      case 'unsold_food':
        return t('foodWasteSourceUnsold');
    }
  }

  function getLeftoverLabel(level: TrayLeftoverLevel): string {
    switch (level) {
      case 'none':
        return t('trayLeftoverNone');
      case 'light':
        return t('trayLeftoverLight');
      case 'moderate':
        return t('trayLeftoverModerate');
      case 'heavy':
        return t('trayLeftoverHeavy');
    }
  }

  async function handleSaveThreshold(canteenId: string) {
    const val = Number(thresholdEdits[canteenId]);
    if (!Number.isFinite(val) || val < 1 || val > 5000) {
      setErrorMessage(t('errorGeneric'));
      return;
    }
    setSavingThresholdCanteenId(canteenId);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { threshold } = await updateWasteThresholdLimit(token, { canteenId, thresholdKg: val });
      setThresholds((prev) => prev.map((th) => (th.canteen_id === canteenId ? threshold : th)));
      setNoticeMessage(t('thresholdUpdatedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 3500);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setSavingThresholdCanteenId(null);
    }
  }

  async function handleAdminWaterSubmit(e: FormEvent) {
    e.preventDefault();
    const trays = Number(waterTrays);
    const liters = Number(waterLiters);
    if (!adminLogCanteenId || !Number.isFinite(trays) || trays < 0 || !Number.isFinite(liters) || liters <= 0) {
      setErrorMessage(t('errorGeneric'));
      return;
    }
    setIsSavingWater(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { log } = await submitAdminWaterLog(token, {
        canteenId: adminLogCanteenId,
        traysWashed: Math.round(trays),
        waterLiters: liters,
        washMethod: waterMethod,
        notes: waterNotes.trim(),
      });
      setWaterLogs((prev) => [log, ...prev]);
      setWaterTrays('');
      setWaterLiters('');
      setWaterNotes('');
      setNoticeMessage(t('waterLogSavedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 3500);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSavingWater(false);
    }
  }

  async function handleAdminFoodWasteSubmit(e: FormEvent) {
    e.preventDefault();
    const kg = Number(foodWeightKg);
    if (!adminLogCanteenId || !Number.isFinite(kg) || kg <= 0) {
      setErrorMessage(t('errorGeneric'));
      return;
    }
    setIsSavingFoodWaste(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const res = await submitAdminFoodWasteLog(token, {
        canteenId: adminLogCanteenId,
        source: foodSource,
        wasteType: foodWasteType,
        weightKg: kg,
        notes: foodNotes.trim(),
      });
      setFoodWasteLogs((prev) => [res.log, ...prev]);
      setThresholds((prev) =>
        prev.map((th) => (th.canteen_id === adminLogCanteenId ? res.threshold : th))
      );
      setFoodWeightKg('');
      setFoodNotes('');
      setNoticeMessage(
        res.newlyMet ? t('thresholdMetAlertNotice') : t('foodWasteLogSavedNotice')
      );
      window.setTimeout(() => setNoticeMessage(null), 4500);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSavingFoodWaste(false);
    }
  }

  function jumpToFilteredStatus(status: WasteRequestStatus | '') {
    setFilterStatus(status);
    setFilterCanteen('');
    setFilterType('');
    setFilterCollector('');
    setFilterPeriod('all');
    setFilterDate('');
    setSearchTerm('');
    setSection('records');
  }

  async function handleExportCsv() {
    setIsExporting(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      await downloadAdminWasteCsv(token, activeFilters);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsExporting(false);
    }
  }

  async function handleCompleteRecord(rec: WasteManagementRecord) {
    if (!user) return;
    setCompletingId(rec.id);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await completeWasteRecordAdmin(token, rec.id, user.name);
      setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
      setNoticeMessage(`${t('adminCompletedSuccessNotice')} (${record.request_code})`);
      window.setTimeout(() => setNoticeMessage(null), 4000);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setCompletingId(null);
    }
  }

  async function handleCancelAvailableRequest(rec: WasteManagementRecord) {
    if (!user) return;
    setCancellingId(rec.id);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await cancelAdminWasteRequest(token, rec.id, user.name);
      setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
      setConfirmingCancelId(null);
      setNoticeMessage(`${t('adminRequestCancelledNotice')} (${record.request_code})`);
      window.setTimeout(() => setNoticeMessage(null), 3500);
      void loadDashboard(true);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'cannot_cancel_non_available') {
        setErrorMessage('This request was already accepted by a collector and can no longer be cancelled.');
        void loadRecords(true);
      } else {
        setErrorMessage(t('errorGeneric'));
      }
      setConfirmingCancelId(null);
    } finally {
      setCancellingId(null);
    }
  }

  async function handleRegisterCollector(e: FormEvent) {
    e.preventDefault();
    const pickedUser = eligibleCollectorUsers.find((u) => u.uid === collectorUserId);
    if (!pickedUser) return;
    setIsSavingCollector(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      if (pickedUser.role !== 'waste_collector') {
        const okRole = await onChangeUserRole(pickedUser.id, 'waste_collector');
        if (!okRole) throw new Error('role_update_failed');
      }
      const { collector } = await saveWasteCollectorAccount(token, {
        userId: pickedUser.uid,
        name: pickedUser.name,
        email: pickedUser.email,
        phone: collectorPhone.trim(),
        zone: collectorZone.trim(),
        isActive: true,
      });
      setCollectors((prev) => {
        const exists = prev.some((c) => c.id === collector.id);
        return exists ? prev.map((c) => (c.id === collector.id ? collector : c)) : [collector, ...prev];
      });
      setCollectorUserId('');
      setCollectorPhone('');
      setCollectorZone('');
      setNoticeMessage(t('wasteCollectorSavedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 4000);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSavingCollector(false);
    }
  }

  async function handleUpdateCollectorZone(col: WasteCollectorProfile, nextZone: string) {
    setTogglingCollectorId(col.id);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { collector } = await updateWasteCollectorAccount(token, col.id, {
        zone: nextZone.trim(),
      });
      setCollectors((prev) => prev.map((c) => (c.id === collector.id ? collector : c)));
      setCollectorZoneDrafts((prev) => {
        const next = { ...prev };
        delete next[col.id];
        return next;
      });
      setNoticeMessage(t('wasteCollectorSavedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 3000);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setTogglingCollectorId(null);
    }
  }

  async function handleToggleCollectorActive(col: WasteCollectorProfile) {
    setTogglingCollectorId(col.id);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { collector } = await updateWasteCollectorAccount(token, col.id, {
        is_active: col.is_active !== 1,
      });
      setCollectors((prev) => prev.map((c) => (c.id === collector.id ? collector : c)));
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setTogglingCollectorId(null);
    }
  }

  async function handleCreateCanteen(e: FormEvent) {
    e.preventDefault();
    if (newCanteenName.trim().length < 2) return;
    setIsAddingCanteen(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { canteen } = await createCampusCanteen(token, {
        name: newCanteenName.trim(),
        location: newCanteenLocation.trim(),
      });
      setCanteens((prev) => [...prev, canteen]);
      setNewCanteenName('');
      setNewCanteenLocation('');
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsAddingCanteen(false);
    }
  }

  async function handleMarkAllRead() {
    const token = await getIdToken();
    if (!token) return;
    await markAllWasteNotificationsAsRead(token).catch(() => {});
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  }

  function openPublishModal() {
    const activeCanteens = canteens.filter((c) => c.is_active === 1);
    const defaultCanteen = activeCanteens[0] ?? canteens[0];
    setEditingRecordId(null);
    setFormCanteenId(defaultCanteen?.id ?? '');
    setFormLocation(defaultCanteen?.location ?? '');
    setFormWasteType('compostable');
    setFormUnit('kg');
    setFormQuantity('');
    setFormDescription('');
    setFormInstructions('');
    setFormPickupDate(getTodayIsoDate());
    setFormPickupTime('16:00');
    setFormPhotoPath('');
    setFormLinkUnrequested(false);
    setErrorMessage(null);
    setIsPublishModalOpen(true);
  }

  function openPublishFromThreshold(th: CanteenThresholdSummary) {
    const canteen = canteens.find((c) => c.id === th.canteen_id);
    setEditingRecordId(null);
    setFormCanteenId(th.canteen_id);
    setFormLocation(canteen?.location || th.canteen_name);
    setFormWasteType('compostable');
    setFormUnit('kg');
    setFormQuantity(String(Math.max(1, th.accumulated_kg)));
    setFormDescription(
      `Threshold met (${th.accumulated_kg} / ${th.threshold_kg} kg across ${th.unrequested_count} daily log(s)).`
    );
    setFormInstructions('Wet organic waste ready for composting pickup.');
    setFormPickupDate(getTodayIsoDate());
    setFormPickupTime('16:00');
    setFormPhotoPath('');
    setFormLinkUnrequested(true);
    setErrorMessage(null);
    setIsPublishModalOpen(true);
  }

  function openEditModal(rec: WasteManagementRecord) {
    setEditingRecordId(rec.id);
    setFormCanteenId(rec.canteen_id);
    setFormWasteType(rec.waste_type);
    setFormQuantity(String(rec.quantity));
    setFormUnit(rec.unit);
    setFormLocation(rec.pickup_location);
    setFormDescription(rec.description || '');
    setFormInstructions(rec.collection_instructions || '');
    setFormPickupDate(rec.pickup_date || getTodayIsoDate());
    setFormPickupTime(rec.scheduled_time || '16:00');
    setFormPhotoPath(rec.staff_photo_path || '');
    setFormLinkUnrequested(false);
    setErrorMessage(null);
    setIsPublishModalOpen(true);
  }

  async function handleWastePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingWastePhoto(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const photoPath = await uploadWastePhoto(token, file);
      setFormPhotoPath(photoPath);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'image_too_large') {
        setErrorMessage(t('imageTooLargeError'));
      } else if (code === 'invalid_image_type') {
        setErrorMessage(t('imageTypeError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsUploadingWastePhoto(false);
      e.target.value = '';
    }
  }

  async function handlePublishOrEditSubmit(e: FormEvent) {
    e.preventDefault();
    const qty = Number(formQuantity);
    if (
      !formCanteenId ||
      !Number.isFinite(qty) ||
      qty <= 0 ||
      qty > 10000 ||
      !formLocation.trim() ||
      !formPickupDate ||
      !formPickupTime
    ) {
      setErrorMessage('Please complete Canteen, Quantity, Pickup Location, Pickup Date, and Pickup Time.');
      return;
    }

    setIsSavingRequest(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');

      if (editingRecordId) {
        const { record } = await updateAdminWasteRequest(token, editingRecordId, {
          canteenId: formCanteenId,
          wasteType: formWasteType,
          quantity: qty,
          unit: formUnit,
          pickupLocation: formLocation.trim(),
          pickupDate: formPickupDate,
          scheduledTime: formPickupTime,
          description: formDescription.trim(),
          collectionInstructions: formInstructions.trim(),
          photoPath: formPhotoPath,
        });
        setIsPublishModalOpen(false);
        setEditingRecordId(null);
        setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
        setNoticeMessage(`${t('adminUpdateSuccessNotice')} (${record.request_code})`);
      } else {
        const { record, phoneDispatch } = await publishAdminWasteRequest(token, {
          canteenId: formCanteenId,
          wasteType: formWasteType,
          quantity: qty,
          unit: formUnit,
          pickupLocation: formLocation.trim(),
          pickupDate: formPickupDate,
          scheduledTime: formPickupTime,
          description: formDescription.trim(),
          collectionInstructions: formInstructions.trim(),
          photoPath: formPhotoPath || undefined,
          adminName: user?.name,
          linkUnrequestedLogs: formLinkUnrequested || undefined,
        });
        setIsPublishModalOpen(false);
        setFormLinkUnrequested(false);
        setRecords((prev) => [record, ...prev]);
        setSection('records');
        let smsNote = '';
        if (phoneDispatch) {
          if (phoneDispatch.configured) {
            smsNote = ` · SMS alerts sent to ${phoneDispatch.sentCount}/${phoneDispatch.totalWithPhone} collector phone(s).`;
          } else if (phoneDispatch.totalWithPhone > 0) {
            smsNote = ` · In-app & email alerts sent (${phoneDispatch.totalWithPhone} collector phone(s) ready once TWILIO_* env vars are added).`;
          }
        }
        setNoticeMessage(`${t('adminPublishSuccessNotice')} (${record.request_code})${smsNote}`);
      }

      window.setTimeout(() => setNoticeMessage(null), 5000);
      void loadDashboard(true);
      void loadRecords(true);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'cannot_edit_non_available') {
        setErrorMessage('This request has already been accepted by a collector and can no longer be edited.');
        setIsPublishModalOpen(false);
        void loadRecords(true);
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsSavingRequest(false);
    }
  }

  function openEntryModal(rec: WasteManagementRecord) {
    setEntryRecord(rec);
    setEntryQty(String(rec.collected_quantity ?? rec.quantity));
    setEntryRemarks(rec.collector_remarks || '');
    setEntryPhotoPath(rec.completion_photo_path || '');
    setEntryMarkCompleted(true);
    setErrorMessage(null);
  }

  async function handleEntryPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingEntryPhoto(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const photoPath = await uploadWastePhoto(token, file);
      setEntryPhotoPath(photoPath);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'image_too_large') {
        setErrorMessage(t('imageTooLargeError'));
      } else if (code === 'invalid_image_type') {
        setErrorMessage(t('imageTypeError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
    } finally {
      setIsUploadingEntryPhoto(false);
      e.target.value = '';
    }
  }

  async function handleEntrySubmit(e: FormEvent) {
    e.preventDefault();
    if (!entryRecord || !user) return;
    const numericQty = Number(entryQty);
    if (!Number.isFinite(numericQty) || numericQty <= 0) {
      setErrorMessage(t('errorGeneric'));
      return;
    }

    setIsSavingEntry(true);
    setErrorMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await submitWasteCollectionEntry(token, entryRecord.id, {
        collectedQuantity: numericQty,
        remarks: entryRemarks.trim(),
        completionPhotoPath: entryPhotoPath || undefined,
        markCompleted: entryMarkCompleted,
        verifiedBy: user.name,
      });
      setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
      setEntryRecord(null);
      setNoticeMessage(`${t('wasteEntrySavedNotice')} (${record.request_code})`);
      window.setTimeout(() => setNoticeMessage(null), 4000);
      void loadDashboard(true);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSavingEntry(false);
    }
  }

  const unreadNotifications = notifications.filter((n) => n.is_read === 0);

  const maxDailyCombined = useMemo(() => {
    if (!analytics) return 1;
    return Math.max(1, ...analytics.dailyTrend.map((d) => d.kg + d.liters));
  }, [analytics]);

  const maxMonthlyCombined = useMemo(() => {
    if (!analytics) return 1;
    return Math.max(1, ...analytics.monthlyTrend.map((m) => m.kg + m.liters));
  }, [analytics]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C] flex items-center gap-2">
            <Recycle className="w-6 h-6 text-[#1B6B4A]" aria-hidden="true" />
            <span>{t('adminWasteTitle')}</span>
          </h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('adminWasteHelper')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openPublishModal}
            className="min-h-[42px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('adminPublishWasteBtn')}</span>
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleExportCsv()}
            className="min-h-[42px] px-4 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('adminWasteExportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadDashboard(false);
              void loadRecords(false);
            }}
            className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('adminWasteRefresh')}</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="inline-flex flex-wrap rounded-2xl border border-[#E4DDD0] bg-white p-1 gap-1">
        <button
          type="button"
          onClick={() => setSection('analytics')}
          className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            section === 'analytics'
              ? 'bg-[#17378C] text-white'
              : 'text-[#5A6275] hover:text-[#17378C]'
          }`}
        >
          {t('wasteAnalyticsTab')}
        </button>
        <button
          type="button"
          onClick={() => setSection('sustainability')}
          className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
            section === 'sustainability'
              ? 'bg-[#1B6B4A] text-white'
              : 'text-[#5A6275] hover:text-[#1B6B4A]'
          }`}
        >
          <Leaf className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('adminSustainabilityTab')}</span>
        </button>
        <button
          type="button"
          onClick={() => setSection('records')}
          className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            section === 'records'
              ? 'bg-[#17378C] text-white'
              : 'text-[#5A6275] hover:text-[#17378C]'
          }`}
        >
          {t('wasteRecordsTab')} ({records.length})
        </button>
        <button
          type="button"
          onClick={() => setSection('collectors')}
          className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            section === 'collectors'
              ? 'bg-[#17378C] text-white'
              : 'text-[#5A6275] hover:text-[#17378C]'
          }`}
        >
          {t('wasteCollectorsTab')} ({collectors.length})
        </button>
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

      {noticeMessage && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6] text-sm font-semibold text-[#1B6B4A]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{noticeMessage}</span>
        </div>
      )}

      {/* Unread Admin Notifications */}
      {unreadNotifications.length > 0 && (
        <section className="bg-[#FFF9ED] border border-[#E5A11E]/40 rounded-3xl p-4 sm:p-5 space-y-2.5">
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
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

      {isLoading && !analytics ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
          {t('loading')}
        </div>
      ) : null}

      {/* SECTION 1: MONITORING, ANALYTICS & TRENDS */}
      {section === 'analytics' && analytics && (
        <div className="space-y-6">
          {/* Live Request Status Monitoring (clickable to filter) */}
          <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#17378C]">{t('adminMonitoringHeading')}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <button
                type="button"
                onClick={() => jumpToFilteredStatus('')}
                className="text-left bg-[#FAF7F0] hover:bg-[#E9EFFB]/60 border border-[#E4DDD0] rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#5A6275]">{t('monitorTotalRequests')}</p>
                <p className="text-2xl font-bold text-[#1B243B] mt-1 tabular-nums">
                  {analytics.statusCounts.total}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('available')}
                className="text-left bg-[#FFF9ED] hover:bg-[#FFF3D6] border border-[#E5A11E]/35 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#9A630A]">{t('monitorAvailable')}</p>
                <p className="text-2xl font-bold text-[#9A630A] mt-1 tabular-nums">
                  {analytics.statusCounts.available}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('accepted')}
                className="text-left bg-[#E9EFFB]/60 hover:bg-[#E9EFFB] border border-[#17378C]/25 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#17378C]">{t('monitorAccepted')}</p>
                <p className="text-2xl font-bold text-[#17378C] mt-1 tabular-nums">
                  {analytics.statusCounts.accepted}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('on_the_way')}
                className="text-left bg-[#E6F4FA]/70 hover:bg-[#E6F4FA] border border-[#0E7490]/25 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#155E75]">{t('monitorOnTheWay')}</p>
                <p className="text-2xl font-bold text-[#155E75] mt-1 tabular-nums">
                  {analytics.statusCounts.onTheWay}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('collected')}
                className="text-left bg-[#DCF0E6]/60 hover:bg-[#DCF0E6] border border-[#1B6B4A]/30 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#1B6B4A]">{t('monitorCollected')}</p>
                <p className="text-2xl font-bold text-[#1B6B4A] mt-1 tabular-nums">
                  {analytics.statusCounts.collected}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('composting')}
                className="text-left bg-[#E8F5E9]/70 hover:bg-[#E8F5E9] border border-[#1B6B4A]/30 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#1B6B4A]">{t('monitorComposting')}</p>
                <p className="text-2xl font-bold text-[#1B6B4A] mt-1 tabular-nums">
                  {analytics.statusCounts.composting}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('delivered_to_garden')}
                className="text-left bg-[#E0F2F1]/70 hover:bg-[#E0F2F1] border border-[#0F5E59]/30 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#0F5E59]">{t('monitorGardenDelivered')}</p>
                <p className="text-2xl font-bold text-[#0F5E59] mt-1 tabular-nums">
                  {analytics.statusCounts.deliveredToGarden}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('completed')}
                className="text-left bg-[#1B6B4A]/10 hover:bg-[#1B6B4A]/20 border border-[#1B6B4A]/35 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#1B6B4A]">{t('monitorCompleted')}</p>
                <p className="text-2xl font-bold text-[#1B6B4A] mt-1 tabular-nums">
                  {analytics.statusCounts.completed}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('cancelled')}
                className="text-left bg-[#FDECEC]/60 hover:bg-[#FDECEC] border border-[#C03B2B]/25 rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#C03B2B]">{t('monitorCancelled')}</p>
                <p className="text-2xl font-bold text-[#C03B2B] mt-1 tabular-nums">
                  {analytics.statusCounts.cancelled}
                </p>
              </button>

              <button
                type="button"
                onClick={() => jumpToFilteredStatus('available')}
                className="text-left bg-[#FAF7F0] hover:bg-[#FFF3D6] border border-[#E4DDD0] rounded-2xl p-3.5 transition-colors cursor-pointer"
              >
                <p className="text-xs font-semibold text-[#5A6275]">{t('monitorUnaccepted')}</p>
                <p className="text-2xl font-bold text-[#B77911] mt-1 tabular-nums">
                  {analytics.statusCounts.unaccepted}
                </p>
              </button>
            </div>
          </section>

          {/* Waste Volume & Category KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteToday')}</p>
              <p className="text-xl font-bold text-[#17378C] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.generatedToday)}
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.cards.generatedToday.count} logs · {analytics.todayDate}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWastePending')}</p>
              <p className="text-xl font-bold text-[#B77911] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.pendingCollection)}
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.cards.pendingCollection.count} active pickups
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteCollected')}</p>
              <p className="text-xl font-bold text-[#1B6B4A] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.collectedTotal)}
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.cards.collectedTotal.count} collected
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiActiveCollectors')}</p>
              <p className="text-xl font-bold text-[#17378C] mt-1 tabular-nums">
                {analytics.cards.activeCollectors}
              </p>
              <p className="text-xs text-[#5A6275] mt-1">
                {t('monitorUnaccepted')}:{' '}
                <strong className="text-[#C03B2B] tabular-nums">
                  {analytics.statusCounts.unaccepted}
                </strong>
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteCompostable')}</p>
              <p className="text-lg font-bold text-[#1B6B4A] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.compostableTotal)}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteLiquid')}</p>
              <p className="text-lg font-bold text-[#155E75] mt-1 tabular-nums">
                {analytics.cards.liquidTotal.liters} L
                {analytics.cards.liquidTotal.kg > 0 ? ` · ${analytics.cards.liquidTotal.kg} kg` : ''}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteSolid')}</p>
              <p className="text-lg font-bold text-[#17378C] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.solidTotal)}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('kpiWasteRecyclable')}</p>
              <p className="text-lg font-bold text-[#9A630A] mt-1 tabular-nums">
                {formatUnitTotals(analytics.cards.recyclableTotal)}
              </p>
            </div>
          </div>

          {/* Daily / Weekly / Monthly Period Summary */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('wastePeriodDaily')}</p>
              <p className="text-lg font-bold text-[#1B243B] mt-1 tabular-nums">
                {analytics.periodTotals.daily.kg} kg · {analytics.periodTotals.daily.liters} L
              </p>
              <p className="text-xs text-[#5A6275] tabular-nums">
                {analytics.periodTotals.daily.count} entries
              </p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('wastePeriodWeekly')}</p>
              <p className="text-lg font-bold text-[#1B243B] mt-1 tabular-nums">
                {analytics.periodTotals.weekly.kg} kg · {analytics.periodTotals.weekly.liters} L
              </p>
              <p className="text-xs text-[#5A6275] tabular-nums">
                {analytics.periodTotals.weekly.count} entries
              </p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275]">{t('wastePeriodMonthly')}</p>
              <p className="text-lg font-bold text-[#1B243B] mt-1 tabular-nums">
                {analytics.periodTotals.monthly.kg} kg · {analytics.periodTotals.monthly.liters} L
              </p>
              <p className="text-xs text-[#5A6275] tabular-nums">
                {analytics.periodTotals.monthly.count} entries
              </p>
            </div>
          </div>

          {/* Daily & Monthly Waste Trend Graphs */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Daily 14-day Bar Chart */}
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#17378C]">{t('wasteTrendDailyTitle')}</h2>
                <div className="flex items-center gap-3 text-[11px] font-semibold text-[#5A6275]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#17378C]" /> kg
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#1B6B4A]" /> L
                  </span>
                </div>
              </div>
              <div className="h-48 flex items-end gap-1.5 sm:gap-2 pt-4 border-b border-[#E4DDD0] pb-2">
                {analytics.dailyTrend.map((day) => {
                  const kgPct = Math.round((day.kg / maxDailyCombined) * 100);
                  const lPct = Math.round((day.liters / maxDailyCombined) * 100);
                  return (
                    <div
                      key={day.date}
                      title={`${day.date}: ${day.kg} kg, ${day.liters} L (${day.count} entries)`}
                      className="flex-1 flex flex-col items-center justify-end h-full min-w-0 group"
                    >
                      <div className="w-full flex-1 flex flex-col justify-end gap-0.5 max-w-[26px]">
                        {day.liters > 0 && (
                          <div
                            className="w-full rounded-t bg-[#1B6B4A] transition-all"
                            style={{ height: `${Math.max(4, lPct)}%` }}
                          />
                        )}
                        {day.kg > 0 && (
                          <div
                            className="w-full rounded-t bg-[#17378C] transition-all"
                            style={{ height: `${Math.max(4, kgPct)}%` }}
                          />
                        )}
                        {day.kg === 0 && day.liters === 0 && (
                          <div className="w-full h-1 rounded bg-[#E4DDD0]" />
                        )}
                      </div>
                      <span className="text-[10px] text-[#5A6275] mt-1.5 tabular-nums truncate w-full text-center">
                        {day.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Monthly 6-Month Bar Chart */}
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#17378C]">{t('wasteTrendMonthlyTitle')}</h2>
                <div className="flex items-center gap-3 text-[11px] font-semibold text-[#5A6275]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#17378C]" /> kg
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#E5A11E]" /> L
                  </span>
                </div>
              </div>
              <div className="h-48 flex items-end gap-3 pt-4 border-b border-[#E4DDD0] pb-2">
                {analytics.monthlyTrend.map((m) => {
                  const kgPct = Math.round((m.kg / maxMonthlyCombined) * 100);
                  const lPct = Math.round((m.liters / maxMonthlyCombined) * 100);
                  return (
                    <div
                      key={m.month}
                      title={`${m.month}: ${m.kg} kg, ${m.liters} L (${m.count} entries)`}
                      className="flex-1 flex flex-col items-center justify-end h-full min-w-0"
                    >
                      <span className="text-[10px] font-bold text-[#1B243B] tabular-nums mb-1">
                        {m.kg + m.liters > 0 ? `${m.kg}k/${m.liters}L` : '0'}
                      </span>
                      <div className="w-full flex-1 flex items-end justify-center gap-1 max-w-[44px]">
                        <div
                          className="flex-1 rounded-t bg-[#17378C] transition-all"
                          style={{ height: m.kg > 0 ? `${Math.max(6, kgPct)}%` : '3px' }}
                        />
                        <div
                          className="flex-1 rounded-t bg-[#E5A11E] transition-all"
                          style={{ height: m.liters > 0 ? `${Math.max(6, lPct)}%` : '3px' }}
                        />
                      </div>
                      <span className="text-[11px] text-[#5A6275] mt-1.5 tabular-nums">
                        {m.month}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SECTION 1B: SUSTAINABILITY DASHBOARD & ADMIN LOGGING */}
      {section === 'sustainability' && analytics && (
        <div className="space-y-6">
          <div className="bg-gradient-to-r from-[#1B6B4A]/10 via-[#E0F2F1]/60 to-[#E9EFFB]/60 border border-[#1B6B4A]/25 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#1B6B4A] flex items-center gap-2">
                <Leaf className="w-5 h-5" aria-hidden="true" />
                <span>{t('adminSustainabilityTitle')}</span>
              </h2>
              <p className="text-xs text-[#5A6275] mt-1">{t('adminSustainabilityHelper')}</p>
            </div>
            <div className="text-xs font-bold text-[#1B6B4A] bg-white border border-[#1B6B4A]/25 rounded-full px-4 py-2 tabular-nums">
              {analytics.sustainability.diversionRatePercent}% {t('kpiCompostDiversion')}
            </div>
          </div>

          {/* Sustainability KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275] flex items-center gap-1.5">
                <Utensils className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                <span>{t('kpiTrayReturns')}</span>
              </p>
              <p className="text-2xl font-bold text-[#17378C] mt-1 tabular-nums">
                {analytics.sustainability.totalTrayReturns}
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.sustainability.traysWithLeftovers} {t('trayLeftoverLabel').toLowerCase()}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275] flex items-center gap-1.5">
                <Droplets className="w-3.5 h-3.5 text-[#0E7490]" aria-hidden="true" />
                <span>{t('kpiWaterUsage')}</span>
              </p>
              <p className="text-2xl font-bold text-[#155E75] mt-1 tabular-nums">
                {analytics.sustainability.totalWaterLiters} L
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.sustainability.todayWaterLiters} L today ·{' '}
                {analytics.sustainability.avgWaterPerTray} L/{t('waterTraysUnit')} (
                {analytics.sustainability.totalTraysWashed})
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275] flex items-center gap-1.5">
                <Recycle className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                <span>{t('kpiCompostDiversion')}</span>
              </p>
              <p className="text-2xl font-bold text-[#1B6B4A] mt-1 tabular-nums">
                {analytics.sustainability.compostDivertedKg} kg ({analytics.sustainability.diversionRatePercent}%)
              </p>
              <p className="text-xs text-[#5A6275] mt-1 tabular-nums">
                {analytics.sustainability.totalFoodWasteLoggedKg} kg · {analytics.sustainability.compostingCount}{' '}
                {t('wasteStatusComposting')}
              </p>
            </div>

            <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#5A6275] flex items-center gap-1.5">
                <Sprout className="w-3.5 h-3.5 text-[#0F5E59]" aria-hidden="true" />
                <span>{t('kpiGardenDeliveries')}</span>
              </p>
              <p className="text-2xl font-bold text-[#0F5E59] mt-1 tabular-nums">
                {analytics.sustainability.gardenDeliveredCount}
              </p>
              <p className="text-xs text-[#5A6275] mt-1">
                {t('wasteStatusDeliveredGarden')}
              </p>
            </div>
          </div>

          {/* Canteen Threshold Gauges & Controls */}
          <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#17378C]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[#17378C]">{t('adminThresholdsTitle')}</h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(thresholds.length > 0 ? thresholds : analytics.sustainability.canteenThresholds).map((th) => (
                <div
                  key={th.canteen_id}
                  className={`rounded-2xl border p-4 space-y-3 ${
                    th.threshold_met
                      ? 'bg-[#FFF9ED] border-[#E5A11E]/50'
                      : 'bg-[#FAF7F0] border-[#E4DDD0]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#1B243B]">{th.canteen_name}</p>
                      <p className="text-xs text-[#5A6275] tabular-nums">
                        {th.accumulated_kg} / {th.threshold_kg} {t('wasteUnitKg')} ({th.unrequested_count})
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border ${
                        th.threshold_met
                          ? 'bg-[#FFF3D6] text-[#9A630A] border-[#E5A11E]/40'
                          : 'bg-[#DCF0E6] text-[#1B6B4A] border-[#1B6B4A]/25'
                      }`}
                    >
                      {th.threshold_met ? t('thresholdMetBadge') : t('thresholdContinueBadge')}
                    </span>
                  </div>

                  <div className="w-full h-2 rounded-full bg-white border border-[#E4DDD0] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        th.threshold_met ? 'bg-[#E5A11E]' : 'bg-[#1B6B4A]'
                      }`}
                      style={{ width: `${Math.min(100, th.progress_percent)}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <label className="text-[11px] font-semibold text-[#5A6275]">
                        {t('thresholdLimitLabel')}:
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="5000"
                        step="0.5"
                        value={thresholdEdits[th.canteen_id] ?? String(th.threshold_kg)}
                        onChange={(e) =>
                          setThresholdEdits((prev) => ({ ...prev, [th.canteen_id]: e.target.value }))
                        }
                        className="w-20 min-h-[34px] px-2.5 py-1 text-xs bg-white border border-[#E4DDD0] rounded-lg text-[#1B243B] tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={savingThresholdCanteenId === th.canteen_id}
                        onClick={() => void handleSaveThreshold(th.canteen_id)}
                        className="min-h-[34px] px-3 py-1 rounded-lg border border-[#17378C]/25 bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer disabled:opacity-50"
                      >
                        {t('thresholdSaveBtn')}
                      </button>
                    </div>

                    {th.threshold_met && (
                      <button
                        type="button"
                        onClick={() => openPublishFromThreshold(th)}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('thresholdRequestPickupBtn')}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Admin Record Water & Food Waste Forms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleAdminWaterSubmit}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <Droplets className="w-5 h-5 text-[#0E7490] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold text-[#17378C]">{t('adminRecordWaterTitle')}</h3>
                  <p className="text-xs text-[#5A6275] mt-0.5">{t('waterUsageHelper')}</p>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#5A6275]">
                  {t('adminAddWasteCanteenLabel')}
                </label>
                <select
                  required
                  value={adminLogCanteenId}
                  onChange={(e) => setAdminLogCanteenId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                >
                  {canteens.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('waterTraysWashedLabel')}
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="10000"
                    value={waterTrays}
                    onChange={(e) => setWaterTrays(e.target.value)}
                    placeholder="e.g. 85"
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('waterLitersLabel')}
                  </label>
                  <input
                    type="number"
                    required
                    min="0.5"
                    max="50000"
                    step="0.5"
                    value={waterLiters}
                    onChange={(e) => setWaterLiters(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('waterMethodLabel')}
                  </label>
                  <select
                    value={waterMethod}
                    onChange={(e) => setWaterMethod(e.target.value as WaterWashMethod)}
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                  >
                    <option value="eco_rinse">{t('waterMethodEcoRinse')}</option>
                    <option value="standard_wash">{t('waterMethodStandard')}</option>
                    <option value="recycled_greywater">{t('waterMethodRecycled')}</option>
                  </select>
                </div>
              </div>

              <input
                type="text"
                maxLength={250}
                value={waterNotes}
                onChange={(e) => setWaterNotes(e.target.value)}
                placeholder={t('waterNotesPlaceholder')}
                className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />

              <button
                type="submit"
                disabled={isSavingWater || !adminLogCanteenId || !waterTrays || !waterLiters}
                className="min-h-[40px] px-4 py-2 rounded-full bg-[#155E75] hover:bg-[#0E4A5C] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isSavingWater ? t('wasteSaving') : t('waterSaveLogBtn')}</span>
              </button>
            </form>

            <form
              onSubmit={handleAdminFoodWasteSubmit}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <Recycle className="w-5 h-5 text-[#1B6B4A] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold text-[#17378C]">{t('adminRecordWasteTitle')}</h3>
                  <p className="text-xs text-[#5A6275] mt-0.5">{t('dailyFoodWasteHelper')}</p>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#5A6275]">
                  {t('adminAddWasteCanteenLabel')}
                </label>
                <select
                  required
                  value={adminLogCanteenId}
                  onChange={(e) => setAdminLogCanteenId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                >
                  {canteens.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('foodWasteSourceLabel')}
                  </label>
                  <select
                    value={foodSource}
                    onChange={(e) => setFoodSource(e.target.value as FoodWasteLogSource)}
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                  >
                    <option value="returned_trays">{t('foodWasteSourceTrays')}</option>
                    <option value="kitchen_prep">{t('foodWasteSourcePrep')}</option>
                    <option value="unsold_food">{t('foodWasteSourceUnsold')}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('wasteTypeLabel')}
                  </label>
                  <select
                    value={foodWasteType}
                    onChange={(e) => setFoodWasteType(e.target.value as WasteCategory)}
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                  >
                    <option value="compostable">{t('wasteTypeCompostable')}</option>
                    <option value="solid">{t('wasteTypeSolid')}</option>
                    <option value="recyclable">{t('wasteTypeRecyclable')}</option>
                    <option value="liquid">{t('wasteTypeLiquid')}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-[#5A6275]">
                    {t('foodWasteWeightLabel')}
                  </label>
                  <input
                    type="number"
                    required
                    min="0.1"
                    max="2000"
                    step="0.1"
                    value={foodWeightKg}
                    onChange={(e) => setFoodWeightKg(e.target.value)}
                    placeholder="e.g. 5.5"
                    className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                  />
                </div>
              </div>

              <input
                type="text"
                maxLength={250}
                value={foodNotes}
                onChange={(e) => setFoodNotes(e.target.value)}
                placeholder={t('foodWasteNotesPlaceholder')}
                className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />

              <button
                type="submit"
                disabled={isSavingFoodWaste || !adminLogCanteenId || !foodWeightKg}
                className="min-h-[40px] px-4 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Recycle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isSavingFoodWaste ? t('wasteSaving') : t('foodWasteSaveBtn')}</span>
              </button>
            </form>
          </div>

          {/* Sustainability Recent Logs Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#17378C]">{t('waterRecentLogsTitle')}</h3>
              {waterLogs.length === 0 ? (
                <p className="text-xs text-[#5A6275]">{t('waterLogsEmpty')}</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {waterLogs.slice(0, 15).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] px-3.5 py-2.5 text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#155E75] tabular-nums">
                          {log.water_liters} L · {log.trays_washed} {t('waterTraysUnit')}
                        </span>
                        <span className="text-[#5A6275] tabular-nums">{log.log_date}</span>
                      </div>
                      <p className="text-[#1B243B] font-semibold">
                        {log.canteen_name} · {getWaterMethodLabel(log.wash_method)}
                      </p>
                      <p className="text-[#5A6275]">
                        {log.staff_name}
                        {log.notes ? ` · ${log.notes}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#17378C]">{t('foodWasteRecentTitle')}</h3>
              {foodWasteLogs.length === 0 ? (
                <p className="text-xs text-[#5A6275]">{t('foodWasteLogsEmpty')}</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {foodWasteLogs.slice(0, 15).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] px-3.5 py-2.5 text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#1B6B4A] tabular-nums">
                          {log.weight_kg} {t('wasteUnitKg')} · {getFoodWasteSourceLabel(log.source)}
                        </span>
                        {log.linked_request_id ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#DCF0E6] text-[#1B6B4A]">
                            {t('foodWasteRequestedBadge')}
                          </span>
                        ) : (
                          <span className="text-[#5A6275] tabular-nums">{log.log_date}</span>
                        )}
                      </div>
                      <p className="text-[#1B243B] font-semibold">
                        {log.canteen_name} · {getWasteTypeLabel(log.waste_type)}
                      </p>
                      <p className="text-[#5A6275]">
                        {log.staff_name}
                        {log.notes ? ` · ${log.notes}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#17378C]">{t('recentTrayReturnsTitle')}</h3>
              {trayReturns.length === 0 ? (
                <p className="text-xs text-[#5A6275]">{t('trayReturnsEmpty')}</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {trayReturns.slice(0, 15).map((tr) => (
                    <div
                      key={tr.order_id}
                      className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] px-3.5 py-2.5 text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#17378C] tabular-nums">
                          #{tr.order_number} · {tr.student_name}
                        </span>
                        <span className="font-semibold text-[#1B6B4A]">
                          {getLeftoverLabel(tr.leftover_level)}
                        </span>
                      </div>
                      <p className="text-[#5A6275] tabular-nums">
                        {formatDateTime(tr.returned_at)}
                        {tr.notes ? ` · ${tr.notes}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* SECTION 2: REQUESTS & COLLECTION HISTORY */}
      {section === 'records' && (
        <div className="space-y-4">
          {/* Search & Filters */}
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[#5A6275] absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search code, canteen, location..."
                  className="w-full min-h-[42px] pl-9 pr-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
                />
              </div>

              <select
                value={filterCanteen}
                onChange={(e) => setFilterCanteen(e.target.value)}
                aria-label="Filter by Canteen"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="">All Canteens</option>
                {canteens.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value as WasteCategory | '')}
                aria-label="Filter by Waste Type"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="">All Waste Types</option>
                <option value="solid">{t('wasteTypeSolid')}</option>
                <option value="liquid">{t('wasteTypeLiquid')}</option>
                <option value="compostable">{t('wasteTypeCompostable')}</option>
                <option value="recyclable">{t('wasteTypeRecyclable')}</option>
              </select>

              <select
                value={filterCollector}
                onChange={(e) => setFilterCollector(e.target.value)}
                aria-label="Filter by Collector"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="">All Collectors</option>
                {collectors.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.name}
                  </option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as WasteRequestStatus | '')}
                aria-label="Filter by Status"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="">All Statuses</option>
                <option value="available">{t('wasteStatusAvailable')}</option>
                <option value="accepted">{t('wasteStatusAccepted')}</option>
                <option value="on_the_way">{t('wasteStatusOnTheWay')}</option>
                <option value="collected">{t('wasteStatusCollected')}</option>
                <option value="composting">{t('wasteStatusComposting')}</option>
                <option value="delivered_to_garden">{t('wasteStatusDeliveredGarden')}</option>
                <option value="completed">{t('wasteStatusCompleted')}</option>
                <option value="cancelled">{t('wasteStatusCancelled')}</option>
              </select>

              <select
                value={filterPeriod}
                onChange={(e) => {
                  setFilterPeriod(e.target.value as 'all' | 'daily' | 'weekly' | 'monthly');
                  setFilterDate('');
                }}
                aria-label="Filter by Period"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="all">{t('wastePeriodAll')}</option>
                <option value="daily">{t('wastePeriodDaily')}</option>
                <option value="weekly">{t('wastePeriodWeekly')}</option>
                <option value="monthly">{t('wastePeriodMonthly')}</option>
              </select>

              <input
                type="date"
                value={filterDate}
                onChange={(e) => {
                  setFilterDate(e.target.value);
                  if (e.target.value) setFilterPeriod('all');
                }}
                aria-label="Filter by exact date"
                className="min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
              />

              <button
                type="button"
                onClick={() => {
                  setFilterCanteen('');
                  setFilterType('');
                  setFilterCollector('');
                  setFilterStatus('');
                  setFilterPeriod('all');
                  setFilterDate('');
                  setSearchTerm('');
                }}
                className="min-h-[42px] px-3 py-1.5 rounded-xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {isRecordsLoading ? (
            <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
              {t('loading')}
            </div>
          ) : records.length === 0 ? (
            <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 text-center text-sm text-[#5A6275]">
              No waste records match the current filters yet.
            </div>
          ) : (
            <div className="space-y-3">
              {records.map((rec) => {
                const unitLabel = rec.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg');
                const isConfirmingCancel = confirmingCancelId === rec.id;
                const isCancelling = cancellingId === rec.id;
                return (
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
                          <span className="text-xs font-bold text-[#1B243B]">{rec.canteen_name}</span>
                          <span className="text-xs text-[#5A6275] tabular-nums">· {rec.record_date}</span>
                          <span className="text-[11px] font-semibold text-[#5A6275] bg-[#FAF7F0] border border-[#E4DDD0] rounded-md px-2 py-0.5">
                            {rec.published_by_role === 'admin'
                              ? t('adminPublishedByAdmin')
                              : `${t('adminPublishedByStaff')}: ${rec.staff_name}`}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-[#1B243B] mt-1 tabular-nums">
                          {getWasteTypeLabel(rec.waste_type)} · {rec.quantity} {unitLabel}
                          {rec.collected_quantity !== null && (
                            <span className="ml-2 text-xs text-[#1B6B4A]">
                              ({t('collectorCollectedQtyLabel')}: {rec.collected_quantity} {unitLabel})
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeStyle(
                            rec.status
                          )}`}
                        >
                          {getStatusLabel(rec.status)}
                        </span>

                        {/* Admin can Edit or Cancel ONLY Available requests (NO manual collector assignment) */}
                        {rec.status === 'available' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(rec)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#17378C]/30 bg-[#E9EFFB] hover:bg-[#17378C] hover:text-white text-[#17378C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('adminEditButton')}</span>
                            </button>

                            {isConfirmingCancel ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isCancelling}
                                  onClick={() => void handleCancelAvailableRequest(rec)}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#C03B2B] hover:bg-[#9E2E21] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                                >
                                  {t('adminConfirmCancelBtn')}
                                </button>
                                <button
                                  type="button"
                                  disabled={isCancelling}
                                  onClick={() => setConfirmingCancelId(null)}
                                  className="min-h-[38px] px-3 py-1.5 rounded-full border border-[#E4DDD0] bg-white text-xs font-semibold text-[#5A6275] cursor-pointer"
                                >
                                  {t('cancel')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmingCancelId(rec.id)}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#C03B2B]/30 bg-[#FDECEC] hover:bg-[#C03B2B] hover:text-white text-[#C03B2B] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('adminCancelRequestBtn')}</span>
                              </button>
                            )}
                          </>
                        )}

                        {/* Admin/Staff can log collected weight & remarks on accepted/on_the_way/collected/composting/garden records */}
                        {(rec.status === 'accepted' ||
                          rec.status === 'on_the_way' ||
                          rec.status === 'collected' ||
                          rec.status === 'composting' ||
                          rec.status === 'delivered_to_garden') && (
                          <button
                            type="button"
                            onClick={() => openEntryModal(rec)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#17378C]/30 bg-[#E9EFFB] hover:bg-[#17378C] hover:text-white text-[#17378C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <ClipboardEdit className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('wasteLogEntryBtn')}</span>
                          </button>
                        )}

                        {/* Admin reviews proof & marks Collected / Composting / Garden Delivered request as Completed */}
                        {(rec.status === 'collected' ||
                          rec.status === 'composting' ||
                          rec.status === 'delivered_to_garden') &&
                          rec.collected_quantity !== null && (
                            <button
                              type="button"
                              disabled={completingId === rec.id}
                              onClick={() => void handleCompleteRecord(rec)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {completingId === rec.id
                                  ? t('adminCompletingBtn')
                                  : t('adminMarkCompletedBtn')}
                              </span>
                            </button>
                          )}
                      </div>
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
                      {rec.verified_by && (
                        <span className="text-[#1B6B4A] font-semibold">
                          {t('collectorCompletedByAdmin')}: {rec.verified_by}
                          {rec.verified_at ? ` · ${formatDateTime(rec.verified_at)}` : ''}
                        </span>
                      )}
                      {rec.status === 'cancelled' && rec.cancelled_at && (
                        <span className="text-[#C03B2B] font-semibold">
                          {t('wasteStatusCancelled')} · {formatDateTime(rec.cancelled_at)}
                          {rec.cancelled_by ? ` (${rec.cancelled_by})` : ''}
                        </span>
                      )}
                    </div>

                    {/* Accepted Collector Details Strip (Name, Contact, Acceptance & Collection Timestamps) */}
                    {rec.collector_name && (
                      <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-3.5 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[#17378C] inline-flex items-center gap-1.5">
                            <Truck className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                            <span>
                              {t('adminCollectorDetailsLabel')}: {rec.collector_name}
                              {rec.collector_zone ? ` (${rec.collector_zone})` : ''}
                            </span>
                          </span>
                          {rec.accepted_at && (
                            <span className="text-[#5A6275] inline-flex items-center gap-1 tabular-nums">
                              <Clock className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                              <span>
                                {t('adminAcceptedAtLabel')}: {formatDateTime(rec.accepted_at)}
                              </span>
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#5A6275]">
                          {rec.collector_phone && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Phone className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                              {rec.collector_phone}
                            </span>
                          )}
                          {rec.collector_email && (
                            <span className="inline-flex items-center gap-1">
                              <Mail className="w-3.5 h-3.5 text-[#17378C]" aria-hidden="true" />
                              {rec.collector_email}
                            </span>
                          )}
                          {rec.collected_at && (
                            <span className="inline-flex items-center gap-1 text-[#1B6B4A] font-semibold tabular-nums">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              {t('adminCollectedAtLabel')}: {formatDateTime(rec.collected_at)}
                            </span>
                          )}
                          {rec.composted_at && (
                            <span className="inline-flex items-center gap-1 text-[#1B6B4A] font-semibold tabular-nums">
                              <Recycle className="w-3.5 h-3.5" aria-hidden="true" />
                              {t('collectorCompostedAtLabel')}: {formatDateTime(rec.composted_at)}
                            </span>
                          )}
                          {rec.garden_delivered_at && (
                            <span className="inline-flex items-center gap-1 text-[#0F5E59] font-semibold tabular-nums">
                              <Sprout className="w-3.5 h-3.5" aria-hidden="true" />
                              {t('collectorGardenDeliveredAtLabel')}: {formatDateTime(rec.garden_delivered_at)}
                              {rec.garden_location ? ` (${rec.garden_location})` : ''}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {rec.description && (
                      <p className="text-xs text-[#1B243B] bg-[#FAF7F0] rounded-xl px-3 py-2">
                        <strong>{t('wasteDescriptionLabel')}:</strong> {rec.description}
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
                              className="w-9 h-9 rounded-lg object-cover border border-[#E4DDD0]"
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
                              className="w-9 h-9 rounded-lg object-cover border border-[#1B6B4A]/20"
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
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: WASTE COLLECTOR ACCOUNTS & CANTEENS */}
      {section === 'collectors' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Register Waste Collector */}
            <form
              onSubmit={handleRegisterCollector}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <UserPlus className="w-5 h-5 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-[#17378C]">{t('wasteAddCollectorTitle')}</h2>
                  <p className="text-xs text-[#5A6275] mt-0.5">{t('wasteAddCollectorHelper')}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wc-user" className="block text-xs font-semibold text-[#5A6275]">
                  Registered User Account
                </label>
                <select
                  id="wc-user"
                  required
                  value={collectorUserId}
                  onChange={(e) => setCollectorUserId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                >
                  <option value="">Select user account...</option>
                  {eligibleCollectorUsers.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.name} ({u.email}) — {u.role}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="wc-phone" className="block text-xs font-semibold text-[#5A6275]">
                    {t('wasteCollectorPhoneLabel')}
                  </label>
                  <input
                    id="wc-phone"
                    type="tel"
                    maxLength={24}
                    value={collectorPhone}
                    onChange={(e) => setCollectorPhone(e.target.value)}
                    placeholder="+91 9876543210"
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="wc-zone" className="block text-xs font-semibold text-[#5A6275]">
                    {t('wasteCollectorZoneLabel')}
                  </label>
                  <WasteZoneSelect
                    id="wc-zone"
                    value={collectorZone}
                    onChange={setCollectorZone}
                    canteens={canteens}
                    accent="blue"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSavingCollector || !collectorUserId}
                className="min-h-[44px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>{t('wasteSaveCollectorBtn')}</span>
              </button>
            </form>

            {/* Add Campus Canteen Location */}
            <form
              onSubmit={handleCreateCanteen}
              className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <Building2 className="w-5 h-5 text-[#1B6B4A] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-[#17378C]">Campus Canteens ({canteens.length})</h2>
                  <p className="text-xs text-[#5A6275] mt-0.5">
                    Add new campus canteen locations for staff waste logging and pickup routing.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={newCanteenName}
                  onChange={(e) => setNewCanteenName(e.target.value)}
                  placeholder="Canteen name"
                  className="min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                />
                <input
                  type="text"
                  maxLength={140}
                  value={newCanteenLocation}
                  onChange={(e) => setNewCanteenLocation(e.target.value)}
                  placeholder="Pickup bay / block location"
                  className="min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                />
              </div>

              <button
                type="submit"
                disabled={isAddingCanteen || newCanteenName.trim().length < 2}
                className="min-h-[44px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Canteen</span>
              </button>

              <div className="flex flex-wrap gap-2 pt-1">
                {canteens.map((c) => (
                  <span
                    key={c.id}
                    className="text-xs font-semibold text-[#1B243B] bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl px-3 py-1.5"
                  >
                    {c.name}
                  </span>
                ))}
              </div>
            </form>
          </div>

          {/* Registered Collectors List */}
          <div className="bg-white border border-[#E4DDD0] rounded-3xl overflow-hidden">
            {collectors.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#5A6275]">
                No Waste Collectors registered yet. Collectors can sign up via the Waste Collector portal or be added above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#E4DDD0] bg-[#FAF7F0] text-xs font-bold text-[#5A6275]">
                      <th className="py-3 px-4">Collector Name</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Phone</th>
                      <th className="py-3 px-4">Zone / Vehicle</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4DDD0]">
                    {collectors.map((col) => {
                      const savedZone = col.zone || '';
                      const zoneDraft = collectorZoneDrafts[col.id] ?? savedZone;
                      const zoneDirty = zoneDraft.trim() !== savedZone.trim();
                      return (
                      <tr key={col.id} className="hover:bg-[#FAF7F0]/70">
                        <td className="py-3 px-4 font-semibold text-[#1B243B]">{col.name}</td>
                        <td className="py-3 px-4 text-[#5A6275]">{col.email}</td>
                        <td className="py-3 px-4 text-[#5A6275] tabular-nums whitespace-nowrap">{col.phone || '—'}</td>
                        <td className="py-3 px-4 text-[#5A6275] min-w-[240px]">
                          <div className="flex items-start gap-2">
                            <div className="flex-1 min-w-0">
                              <WasteZoneSelect
                                compact
                                ariaLabel={`${col.name} ${t('wasteCollectorZoneLabel')}`}
                                value={zoneDraft}
                                canteens={canteens}
                                disabled={togglingCollectorId === col.id}
                                onChange={(nextZone) =>
                                  setCollectorZoneDrafts((prev) => ({
                                    ...prev,
                                    [col.id]: nextZone,
                                  }))
                                }
                              />
                            </div>
                            {zoneDirty && (
                              <button
                                type="button"
                                disabled={togglingCollectorId === col.id}
                                onClick={() => void handleUpdateCollectorZone(col, zoneDraft)}
                                className="min-h-[38px] px-3 py-1 rounded-xl bg-[#17378C] hover:bg-[#10286B] disabled:opacity-50 text-white text-xs font-bold shrink-0 cursor-pointer"
                              >
                                {t('adminSaveChanges')}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                              col.is_active === 1
                                ? 'bg-[#DCF0E6] text-[#1B6B4A]'
                                : 'bg-[#FDECEC] text-[#C03B2B]'
                            }`}
                          >
                            {col.is_active === 1 ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={togglingCollectorId === col.id}
                            onClick={() => void handleToggleCollectorActive(col)}
                            className="min-h-[36px] px-3 py-1 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer disabled:opacity-50"
                          >
                            {col.is_active === 1 ? 'Deactivate' : 'Activate'}
                          </button>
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
      )}

      {/* Admin Publish / Edit Open Waste Collection Request Modal (NO manual collector assignment) */}
      {isPublishModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => !isSavingRequest && setIsPublishModalOpen(false)}
        >
          <form
            onSubmit={handlePublishOrEditSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white border border-[#E4DDD0] rounded-3xl p-6 space-y-4 shadow-2xl my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#17378C]">
                  {editingRecordId ? t('adminEditWasteTitle') : t('adminPublishWasteTitle')}
                </h3>
                <p className="text-xs text-[#5A6275] mt-0.5">{t('adminPublishWasteHelper')}</p>
              </div>
              <button
                type="button"
                disabled={isSavingRequest}
                onClick={() => setIsPublishModalOpen(false)}
                aria-label={t('cancel')}
                className="w-8 h-8 rounded-full bg-[#FAF7F0] text-[#5A6275] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-waste-canteen" className="block text-xs font-semibold text-[#5A6275]">
                {t('adminAddWasteCanteenLabel')}
              </label>
              <select
                id="admin-waste-canteen"
                required
                value={formCanteenId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setFormCanteenId(nextId);
                  const picked = canteens.find((c) => c.id === nextId);
                  if (picked && !editingRecordId) {
                    setFormLocation(picked.location || picked.name);
                  }
                }}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              >
                <option value="">Select canteen...</option>
                {canteens
                  .filter((c) => c.is_active === 1 || c.id === formCanteenId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="admin-waste-type" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteTypeLabel')}
                </label>
                <select
                  id="admin-waste-type"
                  required
                  value={formWasteType}
                  onChange={(e) => {
                    const nextType = e.target.value as WasteCategory;
                    setFormWasteType(nextType);
                    setFormUnit(nextType === 'liquid' ? 'liters' : 'kg');
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                >
                  <option value="solid">{t('wasteTypeSolid')}</option>
                  <option value="liquid">{t('wasteTypeLiquid')}</option>
                  <option value="compostable">{t('wasteTypeCompostable')}</option>
                  <option value="recyclable">{t('wasteTypeRecyclable')}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-waste-qty" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteQuantityLabel')}
                </label>
                <input
                  id="admin-waste-qty"
                  type="number"
                  required
                  min="0.1"
                  max="10000"
                  step="0.1"
                  value={formQuantity}
                  onChange={(e) => setFormQuantity(e.target.value)}
                  placeholder="e.g. 12.5"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-waste-unit" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteUnitLabel')}
                </label>
                <select
                  id="admin-waste-unit"
                  required
                  value={formUnit}
                  onChange={(e) => setFormUnit(e.target.value as WasteUnit)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                >
                  <option value="kg">{t('wasteUnitKg')}</option>
                  <option value="liters">{t('wasteUnitLiters')}</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-waste-loc" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteLocationLabel')}
              </label>
              <input
                id="admin-waste-loc"
                type="text"
                required
                minLength={2}
                maxLength={140}
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                placeholder={t('wasteLocationPlaceholder')}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="admin-waste-pdate" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wastePickupDateLabel')}
                </label>
                <input
                  id="admin-waste-pdate"
                  type="date"
                  required
                  value={formPickupDate}
                  onChange={(e) => setFormPickupDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="admin-waste-ptime" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wastePickupTimeLabel')}
                </label>
                <input
                  id="admin-waste-ptime"
                  type="time"
                  required
                  value={formPickupTime}
                  onChange={(e) => setFormPickupTime(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-waste-desc" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteDescriptionLabel')}
              </label>
              <textarea
                id="admin-waste-desc"
                rows={2}
                maxLength={500}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder={t('wasteDescriptionPlaceholder')}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-waste-instructions" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteInstructionsLabel')}
              </label>
              <textarea
                id="admin-waste-instructions"
                rows={2}
                maxLength={500}
                value={formInstructions}
                onChange={(e) => setFormInstructions(e.target.value)}
                placeholder={t('wasteInstructionsPlaceholder')}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            {/* Optional Waste Image Upload */}
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isUploadingWastePhoto ? t('wasteUploadingPhoto') : t('wastePhotoLabel')}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleWastePhotoChange(e)}
                  disabled={isUploadingWastePhoto}
                  className="sr-only"
                />
              </label>
              {formPhotoPath && (
                <div className="flex items-center gap-2 text-xs text-[#1B6B4A] font-semibold">
                  <img
                    src={formPhotoPath}
                    alt="Uploaded waste"
                    className="w-10 h-10 rounded-lg object-cover border border-[#E4DDD0]"
                  />
                  <button
                    type="button"
                    onClick={() => setFormPhotoPath('')}
                    className="text-[#C03B2B] hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSavingRequest}
                onClick={() => setIsPublishModalOpen(false)}
                className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] text-xs font-semibold text-[#5A6275] cursor-pointer"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={
                  isSavingRequest ||
                  isUploadingWastePhoto ||
                  !formCanteenId ||
                  !formQuantity ||
                  !formPickupDate ||
                  !formPickupTime
                }
                className="min-h-[42px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isSavingRequest
                    ? t('adminPublishingBtn')
                    : editingRecordId
                      ? t('adminSaveChanges')
                      : t('adminPublishWasteBtn')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Collection Entry Modal (weight, remarks, proof photo, mark completed) */}
      {entryRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => !isSavingEntry && setEntryRecord(null)}
        >
          <form
            onSubmit={handleEntrySubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-[#E4DDD0] rounded-3xl p-6 space-y-4 shadow-2xl my-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#17378C]">
                  {t('wasteLogEntryTitle')} · {entryRecord.request_code}
                </h3>
                <p className="text-xs text-[#5A6275] mt-0.5">
                  {entryRecord.canteen_name} · {entryRecord.pickup_location}
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingEntry}
                onClick={() => setEntryRecord(null)}
                aria-label={t('cancel')}
                className="w-8 h-8 rounded-full bg-[#FAF7F0] text-[#5A6275] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-entry-qty" className="block text-xs font-semibold text-[#5A6275]">
                {t('collectorCollectedQtyLabel')} (
                {entryRecord.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg')})
              </label>
              <input
                id="admin-entry-qty"
                type="number"
                required
                min="0.1"
                max="10000"
                step="0.1"
                value={entryQty}
                onChange={(e) => setEntryQty(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-entry-remarks" className="block text-xs font-semibold text-[#5A6275]">
                {t('collectorRemarksLabel')}
              </label>
              <textarea
                id="admin-entry-remarks"
                rows={3}
                maxLength={500}
                value={entryRemarks}
                onChange={(e) => setEntryRemarks(e.target.value)}
                placeholder={t('wasteEntryRemarksPlaceholder')}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isUploadingEntryPhoto ? t('wasteUploadingPhoto') : t('collectorProofPhotoLabel')}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleEntryPhotoChange(e)}
                  disabled={isUploadingEntryPhoto}
                  className="sr-only"
                />
              </label>
              {entryPhotoPath && (
                <div className="flex items-center gap-2 text-xs text-[#1B6B4A] font-semibold">
                  <img
                    src={entryPhotoPath}
                    alt="Completion proof"
                    className="w-10 h-10 rounded-lg object-cover border border-[#E4DDD0]"
                  />
                  <button
                    type="button"
                    onClick={() => setEntryPhotoPath('')}
                    className="text-[#C03B2B] hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-[#1B243B] cursor-pointer">
              <input
                type="checkbox"
                checked={entryMarkCompleted}
                onChange={(e) => setEntryMarkCompleted(e.target.checked)}
                className="rounded border-[#D6CCBC] text-[#1B6B4A] focus:ring-[#1B6B4A]"
              />
              <span>{t('wasteEntryMarkCompletedLabel')}</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSavingEntry}
                onClick={() => setEntryRecord(null)}
                className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] text-xs font-semibold text-[#5A6275] cursor-pointer"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={isSavingEntry || isUploadingEntryPhoto || !entryQty}
                className="min-h-[42px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isSavingEntry ? t('wasteSaving') : t('wasteSaveEntryBtn')}</span>
              </button>
            </div>
          </form>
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
