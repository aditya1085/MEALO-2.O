// Canteen Staff Waste Management dashboard: private canteen-scoped waste collection requests, photo proof, status tracking, notifications, plus legacy dish waste log.

import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bell,
  Building2,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardEdit,
  ClipboardList,
  Clock,
  Droplets,
  FileText,
  Gauge,
  Image as ImageIcon,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { TranslationKey } from '../i18n';
import { getTodayIsoDate } from '../lib/firestoreApi';
import type {
  CanteenLocation,
  CanteenThresholdSummary,
  DailyFoodWasteLog,
  DishwashingWaterLog,
  FoodWasteLogSource,
  MenuItem,
  StaffCanteenAssignment,
  TrayReturnRecord,
  WasteCategory,
  WasteManagementRecord,
  WasteNotificationItem,
  WasteReason,
  WasteRecord,
  WasteRequestStatus,
  WasteUnit,
  WaterWashMethod,
} from '../lib/types';
import {
  assignStaffCanteen,
  cancelStaffWasteRequest,
  fetchStaffSustainabilityOverview,
  fetchStaffWasteOverview,
  fetchWasteNotifications,
  markAllWasteNotificationsAsRead,
  submitDailyFoodWasteLog,
  submitDishwashingWaterLog,
  submitStaffWasteRequest,
  submitWasteCollectionEntry,
  updateStaffWasteRequest,
  updateWasteThresholdLimit,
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
      return 'bg-[#E7F5EC] text-[#14583B] border-[#1B6B4A]/40';
    case 'delivered_to_garden':
      return 'bg-[#D2EFE0] text-[#0F5132] border-[#1B6B4A]/45';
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

  const [subTab, setSubTab] = useState<'collection' | 'water_threshold' | 'kitchen'>('collection');

  // Canteen Waste Collection state
  const [assignment, setAssignment] = useState<StaffCanteenAssignment | null>(null);
  const [canteens, setCanteens] = useState<CanteenLocation[]>([]);
  const [records, setRecords] = useState<WasteManagementRecord[]>([]);
  const [notifications, setNotifications] = useState<WasteNotificationItem[]>([]);
  const [isCollectionLoading, setIsCollectionLoading] = useState(true);
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [collectionNotice, setCollectionNotice] = useState<string | null>(null);

  // Step 5 & 6: Water, Daily Food Waste & Threshold Check state
  const [threshold, setThreshold] = useState<CanteenThresholdSummary | null>(null);
  const [waterLogs, setWaterLogs] = useState<DishwashingWaterLog[]>([]);
  const [foodWasteLogs, setFoodWasteLogs] = useState<DailyFoodWasteLog[]>([]);
  const [trayReturns, setTrayReturns] = useState<TrayReturnRecord[]>([]);
  const [traysWashedInput, setTraysWashedInput] = useState('25');
  const [waterLitersInput, setWaterLitersInput] = useState('');
  const [washMethodInput, setWashMethodInput] = useState<WaterWashMethod>('eco_rinse');
  const [waterNotesInput, setWaterNotesInput] = useState('');
  const [isSavingWater, setIsSavingWater] = useState(false);

  const [foodWasteSource, setFoodWasteSource] = useState<FoodWasteLogSource>('returned_trays');
  const [foodWasteType, setFoodWasteType] = useState<WasteCategory>('compostable');
  const [foodWasteKgInput, setFoodWasteKgInput] = useState('');
  const [foodWasteNotesInput, setFoodWasteNotesInput] = useState('');
  const [isSavingFoodWaste, setIsSavingFoodWaste] = useState(false);

  const [thresholdLimitInput, setThresholdLimitInput] = useState('15');
  const [isSavingThreshold, setIsSavingThreshold] = useState(false);
  const [linkLogsOnPublish, setLinkLogsOnPublish] = useState(false);

  // First-time canteen binding
  const [selectedCanteenId, setSelectedCanteenId] = useState('');
  const [isBindingCanteen, setIsBindingCanteen] = useState(false);

  // Publish / Edit Open Waste Pickup Request Modal state (notifies Collectors)
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [formWasteType, setFormWasteType] = useState<WasteCategory>('compostable');
  const [formQuantity, setFormQuantity] = useState('');
  const [formUnit, setFormUnit] = useState<WasteUnit>('kg');
  const [formLocation, setFormLocation] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formPickupDate, setFormPickupDate] = useState(() => getTodayIsoDate());
  const [formPickupTime, setFormPickupTime] = useState('16:00');
  const [formPhotoPath, setFormPhotoPath] = useState('');
  const [isUploadingPublishPhoto, setIsUploadingPublishPhoto] = useState(false);
  const [isSavingRequest, setIsSavingRequest] = useState(false);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Staff Collection Entry state (enter weight, remarks & photo proof on pickup requests)
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [entryQty, setEntryQty] = useState('');
  const [entryRemarks, setEntryRemarks] = useState('');
  const [entryPhotoPath, setEntryPhotoPath] = useState('');
  const [entryMarkCompleted, setEntryMarkCompleted] = useState(true);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSavingEntry, setIsSavingEntry] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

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
        const [overview, notifData, sustainData] = await Promise.all([
          fetchStaffWasteOverview(token),
          fetchWasteNotifications(token),
          fetchStaffSustainabilityOverview(token).catch(() => null),
        ]);
        setAssignment(overview.assignment);
        setCanteens(overview.canteens);
        setRecords(overview.records);
        setNotifications(notifData.notifications);
        if (sustainData) {
          setThreshold(sustainData.threshold);
          if (sustainData.threshold) {
            setThresholdLimitInput(String(sustainData.threshold.threshold_kg));
          }
          setWaterLogs(sustainData.waterLogs);
          setFoodWasteLogs(sustainData.foodWasteLogs);
          setTrayReturns(sustainData.trayReturns);
        }

        if (!overview.assignment && overview.canteens.length > 0) {
          setSelectedCanteenId((prev) => prev || overview.canteens[0].id);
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

  // Silent 10-second live refresh so published pickup requests & collector status appear automatically
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        (subTab === 'collection' || subTab === 'water_threshold') &&
        !isPublishModalOpen &&
        !confirmingCancelId &&
        !editingEntryId &&
        !isUploadingPhoto &&
        !isSavingEntry &&
        !previewPhoto
      ) {
        void loadCollectionData(true);
      }
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [
    loadCollectionData,
    subTab,
    isPublishModalOpen,
    confirmingCancelId,
    editingEntryId,
    isUploadingPhoto,
    isSavingEntry,
    previewPhoto,
  ]);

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
      await loadCollectionData(false);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsBindingCanteen(false);
    }
  }

  function openPublishModal(fromThreshold = false) {
    const boundCanteen = assignment
      ? canteens.find((c) => c.id === assignment.canteen_id)
      : undefined;
    setEditingRecordId(null);
    setLinkLogsOnPublish(fromThreshold);
    setFormWasteType('compostable');
    setFormQuantity(fromThreshold && threshold && threshold.accumulated_kg > 0 ? String(threshold.accumulated_kg) : '');
    setFormUnit('kg');
    setFormLocation(boundCanteen?.location || assignment?.canteen_name || '');
    setFormDescription(
      fromThreshold && threshold
        ? `Accumulated daily food waste threshold reached (${threshold.accumulated_kg} kg across ${threshold.unrequested_count} log(s)).`
        : ''
    );
    setFormInstructions('');
    setFormPickupDate(getTodayIsoDate());
    setFormPickupTime('16:00');
    setFormPhotoPath('');
    setCollectionError(null);
    setIsPublishModalOpen(true);
  }

  function openEditModal(rec: WasteManagementRecord) {
    setEditingRecordId(rec.id);
    setLinkLogsOnPublish(false);
    setFormWasteType(rec.waste_type);
    setFormQuantity(String(rec.quantity));
    setFormUnit(rec.unit);
    setFormLocation(rec.pickup_location);
    setFormDescription(rec.description || '');
    setFormInstructions(rec.collection_instructions || '');
    setFormPickupDate(rec.pickup_date || getTodayIsoDate());
    setFormPickupTime(rec.scheduled_time || '16:00');
    setFormPhotoPath(rec.staff_photo_path || '');
    setCollectionError(null);
    setIsPublishModalOpen(true);
  }

  async function handleLogWaterUsage(e: FormEvent) {
    e.preventDefault();
    const liters = Number(waterLitersInput);
    const trays = Number(traysWashedInput || 0);
    if (!Number.isFinite(liters) || liters <= 0 || !Number.isFinite(trays) || trays < 0) {
      setCollectionError(t('errorGeneric'));
      return;
    }
    setIsSavingWater(true);
    setCollectionError(null);
    setCollectionNotice(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { log } = await submitDishwashingWaterLog(token, {
        traysWashed: trays,
        waterLiters: liters,
        washMethod: washMethodInput,
        notes: waterNotesInput.trim(),
      });
      setWaterLogs((prev) => [log, ...prev]);
      setWaterLitersInput('');
      setWaterNotesInput('');
      setCollectionNotice(`${t('waterLogSavedNotice')} (${log.water_liters} L)`);
      window.setTimeout(() => setCollectionNotice(null), 4000);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsSavingWater(false);
    }
  }

  async function handleLogFoodWaste(e: FormEvent) {
    e.preventDefault();
    const kg = Number(foodWasteKgInput);
    if (!Number.isFinite(kg) || kg <= 0) {
      setCollectionError(t('errorGeneric'));
      return;
    }
    setIsSavingFoodWaste(true);
    setCollectionError(null);
    setCollectionNotice(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { log, threshold: nextThreshold, newlyMet } = await submitDailyFoodWasteLog(token, {
        source: foodWasteSource,
        wasteType: foodWasteType,
        weightKg: kg,
        notes: foodWasteNotesInput.trim(),
      });
      setFoodWasteLogs((prev) => [log, ...prev]);
      setThreshold(nextThreshold);
      setFoodWasteKgInput('');
      setFoodWasteNotesInput('');
      setCollectionNotice(
        newlyMet
          ? t('thresholdMetAlertNotice')
          : `${t('foodWasteLogSavedNotice')} (${log.weight_kg} kg)`
      );
      window.setTimeout(() => setCollectionNotice(null), 5000);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsSavingFoodWaste(false);
    }
  }

  async function handleUpdateThreshold(e: FormEvent) {
    e.preventDefault();
    const limit = Number(thresholdLimitInput);
    if (!Number.isFinite(limit) || limit < 1 || limit > 1000) {
      setCollectionError(t('errorGeneric'));
      return;
    }
    setIsSavingThreshold(true);
    setCollectionError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { threshold: nextThreshold } = await updateWasteThresholdLimit(token, {
        thresholdKg: limit,
      });
      setThreshold(nextThreshold);
      setCollectionNotice(`${t('thresholdUpdatedNotice')} (${nextThreshold.threshold_kg} kg)`);
      window.setTimeout(() => setCollectionNotice(null), 4000);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsSavingThreshold(false);
    }
  }

  async function handlePublishPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPublishPhoto(true);
    setCollectionError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const photoPath = await uploadWastePhoto(token, file);
      setFormPhotoPath(photoPath);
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
      setIsUploadingPublishPhoto(false);
      e.target.value = '';
    }
  }

  async function handlePublishOrEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user || !assignment) return;
    const qty = Number(formQuantity);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000 || !formLocation.trim() || !formPickupDate) {
      setCollectionError(t('errorGeneric'));
      return;
    }

    setIsSavingRequest(true);
    setCollectionError(null);
    setCollectionNotice(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');

      if (editingRecordId) {
        const { record } = await updateStaffWasteRequest(token, editingRecordId, {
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
        setCollectionNotice(`${t('adminUpdateSuccessNotice')} (${record.request_code})`);
      } else {
        const { record, phoneDispatch, threshold: nextThreshold } = await submitStaffWasteRequest(token, {
          wasteType: formWasteType,
          quantity: qty,
          unit: formUnit,
          pickupLocation: formLocation.trim(),
          pickupDate: formPickupDate,
          scheduledTime: formPickupTime || undefined,
          description: formDescription.trim(),
          collectionInstructions: formInstructions.trim() || undefined,
          photoPath: formPhotoPath || undefined,
          staffName: user.name,
          linkUnrequestedLogs: linkLogsOnPublish,
        });
        setIsPublishModalOpen(false);
        setLinkLogsOnPublish(false);
        if (nextThreshold) {
          setThreshold(nextThreshold);
        }
        setRecords((prev) => [record, ...prev]);
        let smsNote = '';
        if (phoneDispatch) {
          if (phoneDispatch.configured) {
            smsNote = ` · SMS alerts sent to ${phoneDispatch.sentCount}/${phoneDispatch.totalWithPhone} collector phone(s).`;
          } else if (phoneDispatch.totalWithPhone > 0) {
            smsNote = ` · In-app & email alerts sent (${phoneDispatch.totalWithPhone} collector phone(s) ready once TWILIO_* env vars are added).`;
          }
        }
        setCollectionNotice(`${t('adminPublishSuccessNotice')} (${record.request_code})${smsNote}`);
      }

      window.setTimeout(() => setCollectionNotice(null), 5000);
      void loadCollectionData(true);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'cannot_edit_non_available') {
        setCollectionError('This request has already been accepted by a collector and can no longer be edited.');
        setIsPublishModalOpen(false);
        void loadCollectionData(true);
      } else {
        setCollectionError(t('errorGeneric'));
      }
    } finally {
      setIsSavingRequest(false);
    }
  }

  async function handleCancelAvailableRequest(rec: WasteManagementRecord) {
    if (!user) return;
    setCancellingId(rec.id);
    setCollectionError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await cancelStaffWasteRequest(token, rec.id, user.name);
      setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
      setConfirmingCancelId(null);
      setCollectionNotice(`${t('adminRequestCancelledNotice')} (${record.request_code})`);
      window.setTimeout(() => setCollectionNotice(null), 4000);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'cannot_cancel_non_available') {
        setCollectionError('This request was already accepted by a collector and can no longer be cancelled.');
        void loadCollectionData(true);
      } else {
        setCollectionError(t('errorGeneric'));
      }
      setConfirmingCancelId(null);
    } finally {
      setCancellingId(null);
    }
  }

  function openEntryForm(rec: WasteManagementRecord) {
    setEditingEntryId(rec.id);
    setEntryQty(String(rec.collected_quantity ?? rec.quantity));
    setEntryRemarks(rec.collector_remarks || '');
    setEntryPhotoPath(rec.completion_photo_path || '');
    setEntryMarkCompleted(true);
    setCollectionError(null);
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
      setEntryPhotoPath(uploadedPath);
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
      e.target.value = '';
    }
  }

  async function handleSubmitEntry(e: FormEvent, recordId: string) {
    e.preventDefault();
    if (!user || !assignment) return;
    const numericQty = Number(entryQty);
    if (!Number.isFinite(numericQty) || numericQty <= 0) {
      setCollectionError(t('errorGeneric'));
      return;
    }

    setIsSavingEntry(true);
    setCollectionError(null);
    setCollectionNotice(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { record } = await submitWasteCollectionEntry(token, recordId, {
        collectedQuantity: numericQty,
        remarks: entryRemarks.trim(),
        completionPhotoPath: entryPhotoPath || undefined,
        markCompleted: entryMarkCompleted,
        verifiedBy: user.name,
      });
      setRecords((prev) => prev.map((r) => (r.id === record.id ? record : r)));
      setEditingEntryId(null);
      setEntryPhotoPath('');
      setCollectionNotice(`${t('wasteEntrySavedNotice')} (${record.request_code})`);
      window.setTimeout(() => setCollectionNotice(null), 5000);
    } catch {
      setCollectionError(t('errorGeneric'));
    } finally {
      setIsSavingEntry(false);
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

        <div className="inline-flex flex-wrap rounded-2xl border border-[#E4DDD0] bg-white p-1 gap-1">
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
            onClick={() => setSubTab('water_threshold')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              subTab === 'water_threshold'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('staffWaterThresholdTab')}</span>
            {threshold?.threshold_met && (
              <span className="w-2 h-2 rounded-full bg-[#E5A11E]" aria-hidden="true" />
            )}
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

      {subTab === 'collection' || subTab === 'water_threshold' ? (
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
              {/* Active Private Canteen Banner + Publish Waste Request CTA */}
              <div className="bg-white border border-[#E4DDD0] rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold text-[#1B243B]">
                      {t('staffBoundCanteenLabel')}:{' '}
                      <span className="text-[#17378C]">{assignment.canteen_name}</span>
                    </p>
                    <p className="text-xs text-[#5A6275]">{t('staffWasteEntryRoleNote')}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openPublishModal(false)}
                    className="min-h-[40px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{t('adminPublishWasteBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadCollectionData(false)}
                    className="min-h-[40px] px-3.5 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('adminWasteRefresh')}</span>
                  </button>
                </div>
              </div>

              {/* Live Threshold Decision Banner (Step 6: No -> Continue logging | Yes -> Request waste pickup) */}
              {threshold && (
                <div
                  className={`rounded-3xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    threshold.threshold_met
                      ? 'bg-[#FFF9ED] border-[#E5A11E]'
                      : 'bg-white border-[#E4DDD0]'
                  }`}
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {threshold.threshold_met ? (
                        <AlertTriangle className="w-4 h-4 text-[#9A630A]" aria-hidden="true" />
                      ) : (
                        <Gauge className="w-4 h-4 text-[#17378C]" aria-hidden="true" />
                      )}
                      <span className="text-xs font-bold text-[#1B243B]">
                        {t('thresholdCheckTitle')}:{' '}
                        <span className="tabular-nums text-[#17378C]">
                          {threshold.accumulated_kg} / {threshold.threshold_kg} kg
                        </span>
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          threshold.threshold_met
                            ? 'bg-[#E5A11E] text-white'
                            : 'bg-[#E9EFFB] text-[#17378C]'
                        }`}
                      >
                        {threshold.threshold_met ? t('thresholdMetBadge') : t('thresholdContinueBadge')}
                      </span>
                    </div>
                    <div className="h-2 w-full max-w-md rounded-full bg-[#E4DDD0] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          threshold.threshold_met ? 'bg-[#E5A11E]' : 'bg-[#1B6B4A]'
                        }`}
                        style={{ width: `${threshold.progress_percent}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {threshold.threshold_met ? (
                      <button
                        type="button"
                        onClick={() => openPublishModal(true)}
                        className="min-h-[40px] px-4 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('thresholdRequestPickupBtn')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSubTab('water_threshold')}
                        className="min-h-[40px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer"
                      >
                        {t('staffLogWaterWasteBtn')}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {subTab === 'water_threshold' ? (
                /* Step 5 & 6: Dishwashing Water Management, Daily Food Waste Logging, Threshold Config & Recent Student Tray Returns */
                <div className="space-y-6">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Dishwashing Water Usage Form */}
                    <form
                      onSubmit={(e) => void handleLogWaterUsage(e)}
                      className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
                    >
                      <div className="flex items-start gap-2.5">
                        <Droplets className="w-5 h-5 text-[#0E7490] mt-0.5 shrink-0" aria-hidden="true" />
                        <div>
                          <h2 className="text-base font-bold text-[#17378C]">{t('waterUsageTitle')}</h2>
                          <p className="text-xs text-[#5A6275] mt-0.5">{t('waterUsageHelper')}</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label htmlFor="staff-trays-washed" className="block text-xs font-semibold text-[#5A6275]">
                            {t('waterTraysWashedLabel')}
                          </label>
                          <input
                            id="staff-trays-washed"
                            type="number"
                            min={0}
                            max={10000}
                            value={traysWashedInput}
                            onChange={(e) => setTraysWashedInput(e.target.value)}
                            className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="staff-water-liters" className="block text-xs font-semibold text-[#5A6275]">
                            {t('waterLitersLabel')}
                          </label>
                          <input
                            id="staff-water-liters"
                            type="number"
                            required
                            min={0.5}
                            max={50000}
                            step="0.5"
                            value={waterLitersInput}
                            onChange={(e) => setWaterLitersInput(e.target.value)}
                            placeholder="e.g. 45"
                            className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="staff-wash-method" className="block text-xs font-semibold text-[#5A6275]">
                            {t('waterMethodLabel')}
                          </label>
                          <select
                            id="staff-wash-method"
                            value={washMethodInput}
                            onChange={(e) => setWashMethodInput(e.target.value as WaterWashMethod)}
                            className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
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
                        value={waterNotesInput}
                        onChange={(e) => setWaterNotesInput(e.target.value)}
                        placeholder={t('waterNotesPlaceholder')}
                        className="w-full min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                      />

                      <button
                        type="submit"
                        disabled={isSavingWater || !waterLitersInput}
                        className="min-h-[42px] px-5 py-2 rounded-full bg-[#0E7490] hover:bg-[#0B5B70] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Droplets className="w-4 h-4" aria-hidden="true" />
                        <span>{isSavingWater ? t('wasteSaving') : t('waterSaveLogBtn')}</span>
                      </button>
                    </form>

                    {/* Daily Food Waste Log + Threshold Configuration */}
                    <div className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
                      <form onSubmit={(e) => void handleLogFoodWaste(e)} className="space-y-4">
                        <div className="flex items-start gap-2.5">
                          <Trash2 className="w-5 h-5 text-[#1B6B4A] mt-0.5 shrink-0" aria-hidden="true" />
                          <div>
                            <h2 className="text-base font-bold text-[#17378C]">{t('dailyFoodWasteTitle')}</h2>
                            <p className="text-xs text-[#5A6275] mt-0.5">{t('dailyFoodWasteHelper')}</p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="staff-fw-source" className="block text-xs font-semibold text-[#5A6275]">
                              {t('foodWasteSourceLabel')}
                            </label>
                            <select
                              id="staff-fw-source"
                              value={foodWasteSource}
                              onChange={(e) => setFoodWasteSource(e.target.value as FoodWasteLogSource)}
                              className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                            >
                              <option value="returned_trays">{t('foodWasteSourceTrays')}</option>
                              <option value="kitchen_prep">{t('foodWasteSourcePrep')}</option>
                              <option value="unsold_food">{t('foodWasteSourceUnsold')}</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="staff-fw-type" className="block text-xs font-semibold text-[#5A6275]">
                              {t('wasteTypeLabel')}
                            </label>
                            <select
                              id="staff-fw-type"
                              value={foodWasteType}
                              onChange={(e) => setFoodWasteType(e.target.value as WasteCategory)}
                              className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                            >
                              <option value="compostable">{t('wasteTypeCompostable')}</option>
                              <option value="solid">{t('wasteTypeSolid')}</option>
                              <option value="recyclable">{t('wasteTypeRecyclable')}</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="staff-fw-kg" className="block text-xs font-semibold text-[#5A6275]">
                              {t('foodWasteWeightLabel')} (kg)
                            </label>
                            <input
                              id="staff-fw-kg"
                              type="number"
                              required
                              min={0.1}
                              max={5000}
                              step="0.1"
                              value={foodWasteKgInput}
                              onChange={(e) => setFoodWasteKgInput(e.target.value)}
                              placeholder="e.g. 6.5"
                              className="w-full min-h-[42px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                            />
                          </div>
                        </div>

                        <input
                          type="text"
                          maxLength={250}
                          value={foodWasteNotesInput}
                          onChange={(e) => setFoodWasteNotesInput(e.target.value)}
                          placeholder={t('foodWasteNotesPlaceholder')}
                          className="w-full min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                        />

                        <button
                          type="submit"
                          disabled={isSavingFoodWaste || !foodWasteKgInput}
                          className="min-h-[42px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" aria-hidden="true" />
                          <span>{isSavingFoodWaste ? t('wasteSaving') : t('foodWasteSaveBtn')}</span>
                        </button>
                      </form>

                      <form
                        onSubmit={(e) => void handleUpdateThreshold(e)}
                        className="border-t border-[#E4DDD0] pt-3.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <label htmlFor="staff-threshold-kg" className="text-xs font-semibold text-[#5A6275]">
                          {t('thresholdLimitLabel')} (kg)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="staff-threshold-kg"
                            type="number"
                            min={1}
                            max={1000}
                            step="0.5"
                            value={thresholdLimitInput}
                            onChange={(e) => setThresholdLimitInput(e.target.value)}
                            className="w-24 min-h-[38px] px-2.5 py-1 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                          />
                          <button
                            type="submit"
                            disabled={isSavingThreshold}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#17378C]/30 bg-[#E9EFFB] hover:bg-[#17378C] hover:text-white text-[#17378C] text-xs font-bold transition-colors cursor-pointer"
                          >
                            {t('thresholdSaveBtn')}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>

                  {/* Recent Logs: Dishwashing Water, Daily Food Waste & Student Tray Returns */}
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                    <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
                      <h3 className="text-sm font-bold text-[#17378C] flex items-center gap-1.5">
                        <Droplets className="w-4 h-4 text-[#0E7490]" aria-hidden="true" />
                        <span>{t('waterRecentLogsTitle')} ({waterLogs.length})</span>
                      </h3>
                      {waterLogs.length === 0 ? (
                        <p className="text-xs text-[#5A6275]">{t('waterLogsEmpty')}</p>
                      ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                          {waterLogs.slice(0, 12).map((w) => (
                            <div
                              key={w.id}
                              className="rounded-xl bg-[#FAF7F0] border border-[#E4DDD0] px-3 py-2 text-xs flex items-center justify-between gap-2"
                            >
                              <div>
                                <p className="font-bold text-[#1B243B] tabular-nums">
                                  {w.water_liters} L · {w.trays_washed} {t('waterTraysUnit')}
                                </p>
                                <p className="text-[11px] text-[#5A6275]">
                                  {w.wash_method === 'eco_rinse'
                                    ? t('waterMethodEcoRinse')
                                    : w.wash_method === 'recycled_greywater'
                                      ? t('waterMethodRecycled')
                                      : t('waterMethodStandard')}
                                  {w.notes ? ` · ${w.notes}` : ''}
                                </p>
                              </div>
                              <span className="text-[11px] text-[#5A6275] tabular-nums shrink-0">
                                {w.log_date}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
                      <h3 className="text-sm font-bold text-[#17378C] flex items-center gap-1.5">
                        <Trash2 className="w-4 h-4 text-[#1B6B4A]" aria-hidden="true" />
                        <span>{t('foodWasteRecentTitle')} ({foodWasteLogs.length})</span>
                      </h3>
                      {foodWasteLogs.length === 0 ? (
                        <p className="text-xs text-[#5A6275]">{t('foodWasteLogsEmpty')}</p>
                      ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                          {foodWasteLogs.slice(0, 12).map((fw) => (
                            <div
                              key={fw.id}
                              className="rounded-xl bg-[#FAF7F0] border border-[#E4DDD0] px-3 py-2 text-xs flex items-center justify-between gap-2"
                            >
                              <div>
                                <p className="font-bold text-[#1B243B] tabular-nums">
                                  {fw.weight_kg} kg · {getWasteTypeLabel(fw.waste_type)}
                                </p>
                                <p className="text-[11px] text-[#5A6275]">
                                  {fw.source === 'returned_trays'
                                    ? t('foodWasteSourceTrays')
                                    : fw.source === 'kitchen_prep'
                                      ? t('foodWasteSourcePrep')
                                      : t('foodWasteSourceUnsold')}
                                  {fw.linked_request_id ? ` · ${t('foodWasteRequestedBadge')}` : ''}
                                </p>
                              </div>
                              <span className="text-[11px] text-[#5A6275] tabular-nums shrink-0">
                                {fw.log_date}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 space-y-3">
                      <h3 className="text-sm font-bold text-[#17378C] flex items-center gap-1.5">
                        <RotateCcw className="w-4 h-4 text-[#17378C]" aria-hidden="true" />
                        <span>{t('recentTrayReturnsTitle')} ({trayReturns.length})</span>
                      </h3>
                      {trayReturns.length === 0 ? (
                        <p className="text-xs text-[#5A6275]">{t('trayReturnsEmpty')}</p>
                      ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                          {trayReturns.slice(0, 12).map((tr) => (
                            <div
                              key={tr.order_id}
                              className="rounded-xl bg-[#FAF7F0] border border-[#E4DDD0] px-3 py-2 text-xs flex items-center justify-between gap-2"
                            >
                              <div>
                                <p className="font-bold text-[#17378C] tabular-nums">
                                  #{tr.order_number} · {tr.student_name || 'Student'}
                                </p>
                                <p className="text-[11px] text-[#5A6275]">
                                  {t('trayLeftoverLabel')}:{' '}
                                  {tr.leftover_level === 'none'
                                    ? t('trayLeftoverNone')
                                    : tr.leftover_level === 'light'
                                      ? t('trayLeftoverLight')
                                      : tr.leftover_level === 'moderate'
                                        ? t('trayLeftoverModerate')
                                        : t('trayLeftoverHeavy')}
                                  {tr.notes ? ` · ${tr.notes}` : ''}
                                </p>
                              </div>
                              <span className="text-[11px] text-[#5A6275] tabular-nums shrink-0">
                                {formatDateTime(tr.returned_at)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              ) : (
              /* Canteen Waste Pickup Requests & Staff Collection Entry */
              <section className="space-y-3">
                <h2 className="text-base font-bold text-[#17378C] flex items-center gap-2">
                  <ClipboardList className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {t('staffWasteHistoryTitle')} ({records.length})
                  </span>
                </h2>

                {records.length === 0 ? (
                  <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 text-center text-sm text-[#5A6275]">
                    {t('staffWasteNoAdminRequests')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {records.map((rec) => {
                      const unitLabel =
                        rec.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg');
                      const canEnterWeight =
                        rec.status === 'accepted' ||
                        rec.status === 'on_the_way' ||
                        rec.status === 'collected' ||
                        rec.status === 'composting' ||
                        rec.status === 'delivered_to_garden';
                      const isEditingThis = editingEntryId === rec.id;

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
                                <span className="text-xs font-semibold text-[#5A6275]">
                                  · {getWasteTypeLabel(rec.waste_type)}
                                </span>
                                <span className="text-xs text-[#5A6275] tabular-nums">
                                  · {rec.record_date}
                                </span>
                              </div>
                              <p className="text-sm font-semibold text-[#1B243B] mt-1 tabular-nums">
                                {rec.quantity} {unitLabel}
                                {rec.collected_quantity !== null && (
                                  <span className="ml-2 text-xs font-semibold text-[#1B6B4A]">
                                    ({t('collectorCollectedQtyLabel')}: {rec.collected_quantity}{' '}
                                    {unitLabel})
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

                              {rec.status === 'available' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(rec)}
                                    className="min-h-[36px] px-3 py-1.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{t('adminEditButton')}</span>
                                  </button>

                                  {confirmingCancelId === rec.id ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={cancellingId === rec.id}
                                        onClick={() => void handleCancelAvailableRequest(rec)}
                                        className="min-h-[36px] px-3 py-1.5 rounded-full bg-[#C03B2B] hover:bg-[#A03022] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                                      >
                                        {t('adminConfirmCancelBtn')}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={cancellingId === rec.id}
                                        onClick={() => setConfirmingCancelId(null)}
                                        className="min-h-[36px] px-3 py-1.5 rounded-full border border-[#E4DDD0] bg-white text-xs font-semibold text-[#5A6275] cursor-pointer"
                                      >
                                        {t('cancel')}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmingCancelId(rec.id)}
                                      className="min-h-[36px] px-3 py-1.5 rounded-full border border-[#C03B2B]/30 bg-[#FDECEC] hover:bg-[#C03B2B] hover:text-white text-[#C03B2B] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>{t('adminCancelRequestBtn')}</span>
                                    </button>
                                  )}
                                </>
                              )}

                              {canEnterWeight && !isEditingThis && (
                                <button
                                  type="button"
                                  onClick={() => openEntryForm(rec)}
                                  className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <ClipboardEdit className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('wasteLogEntryBtn')}</span>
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
                                <CalendarClock
                                  className="w-3.5 h-3.5 text-[#B77911]"
                                  aria-hidden="true"
                                />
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
                              <FileText
                                className="w-3.5 h-3.5 text-[#17378C] mt-0.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span>
                                <strong className="text-[#17378C]">
                                  {t('wasteInstructionsLabel')}:
                                </strong>{' '}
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

                          {/* Inline Staff Collection Entry Form */}
                          {isEditingThis && (
                            <form
                              onSubmit={(e) => void handleSubmitEntry(e, rec.id)}
                              className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4 space-y-3"
                            >
                              <p className="text-xs font-bold text-[#17378C]">
                                {t('wasteLogEntryTitle')} · {rec.request_code}
                              </p>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`staff-entry-qty-${rec.id}`}
                                    className="block text-xs font-semibold text-[#5A6275]"
                                  >
                                    {t('collectorCollectedQtyLabel')} ({unitLabel})
                                  </label>
                                  <input
                                    id={`staff-entry-qty-${rec.id}`}
                                    type="number"
                                    step="0.1"
                                    min={0.1}
                                    max={10000}
                                    required
                                    value={entryQty}
                                    onChange={(e) => setEntryQty(e.target.value)}
                                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                                  />
                                </div>

                                <div className="space-y-1">
                                  <label
                                    htmlFor={`staff-entry-photo-${rec.id}`}
                                    className="block text-xs font-semibold text-[#5A6275]"
                                  >
                                    {t('collectorProofPhotoLabel')}
                                  </label>
                                  <div className="flex items-center gap-2">
                                    <label
                                      htmlFor={`staff-entry-photo-${rec.id}`}
                                      className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <Camera className="w-4 h-4" aria-hidden="true" />
                                      <span>
                                        {isUploadingPhoto
                                          ? t('wasteUploadingPhoto')
                                          : t('wasteUploadPhotoBtn')}
                                      </span>
                                      <input
                                        id={`staff-entry-photo-${rec.id}`}
                                        type="file"
                                        accept="image/jpeg,image/png,image/webp"
                                        onChange={(e) => void handlePhotoChange(e)}
                                        className="hidden"
                                      />
                                    </label>
                                    {entryPhotoPath && (
                                      <img
                                        src={entryPhotoPath}
                                        alt="Proof"
                                        className="w-10 h-10 rounded-lg object-cover border border-[#E4DDD0]"
                                      />
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1">
                                <label
                                  htmlFor={`staff-entry-remarks-${rec.id}`}
                                  className="block text-xs font-semibold text-[#5A6275]"
                                >
                                  {t('collectorRemarksLabel')}
                                </label>
                                <textarea
                                  id={`staff-entry-remarks-${rec.id}`}
                                  rows={2}
                                  maxLength={500}
                                  value={entryRemarks}
                                  onChange={(e) => setEntryRemarks(e.target.value)}
                                  placeholder={t('wasteEntryRemarksPlaceholder')}
                                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                                />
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

                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="submit"
                                  disabled={isSavingEntry || isUploadingPhoto}
                                  className="min-h-[42px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                                  <span>
                                    {isSavingEntry ? t('wasteSaving') : t('wasteSaveEntryBtn')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingEntry}
                                  onClick={() => setEditingEntryId(null)}
                                  className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white text-xs font-semibold text-[#5A6275] cursor-pointer"
                                >
                                  {t('cancel')}
                                </button>
                              </div>
                            </form>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
              )}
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

      {/* Publish / Edit Waste Collection Request Modal (notifies Collectors) */}
      {isPublishModalOpen && assignment && (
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

            <div className="rounded-xl bg-[#FAF7F0] border border-[#E4DDD0] px-3.5 py-2.5 text-xs text-[#1B243B]">
              <span className="font-semibold text-[#5A6275]">{t('staffBoundCanteenLabel')}: </span>
              <span className="font-bold text-[#17378C]">{assignment.canteen_name}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="staff-waste-type" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteTypeLabel')}
                </label>
                <select
                  id="staff-waste-type"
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
                <label htmlFor="staff-waste-qty" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteQuantityLabel')}
                </label>
                <input
                  id="staff-waste-qty"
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
                <label htmlFor="staff-waste-unit" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wasteUnitLabel')}
                </label>
                <select
                  id="staff-waste-unit"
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
              <label htmlFor="staff-waste-loc" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteLocationLabel')}
              </label>
              <input
                id="staff-waste-loc"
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
                <label htmlFor="staff-waste-pdate" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wastePickupDateLabel')}
                </label>
                <input
                  id="staff-waste-pdate"
                  type="date"
                  required
                  value={formPickupDate}
                  onChange={(e) => setFormPickupDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="staff-waste-ptime" className="block text-xs font-semibold text-[#5A6275]">
                  {t('wastePickupTimeLabel')}
                </label>
                <input
                  id="staff-waste-ptime"
                  type="time"
                  required
                  value={formPickupTime}
                  onChange={(e) => setFormPickupTime(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="staff-waste-desc" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteDescriptionLabel')}
              </label>
              <textarea
                id="staff-waste-desc"
                rows={2}
                maxLength={500}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder={t('wasteDescriptionPlaceholder')}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="staff-waste-instructions" className="block text-xs font-semibold text-[#5A6275]">
                {t('wasteInstructionsLabel')}
              </label>
              <textarea
                id="staff-waste-instructions"
                rows={2}
                maxLength={500}
                value={formInstructions}
                onChange={(e) => setFormInstructions(e.target.value)}
                placeholder={t('wasteInstructionsPlaceholder')}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isUploadingPublishPhoto ? t('wasteUploadingPhoto') : t('wastePhotoLabel')}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handlePublishPhotoChange(e)}
                  disabled={isUploadingPublishPhoto}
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
                  isUploadingPublishPhoto ||
                  !formQuantity ||
                  !formLocation.trim() ||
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
