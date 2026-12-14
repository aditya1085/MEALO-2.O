// Admin menu management: add/edit items in English & Hindi, configure Item Type (Ready to Serve / Made to Order),
// Standard Preparation Time, Out of Stock status, Description, upload/Drive photos, and hide or restore items.

import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Flame,
  FolderOpen,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  DEFAULT_MADE_TO_ORDER_PRESETS,
  formatPrepTimeBadge,
  inferMenuItemMeta,
} from '../lib/menuDefaults';
import type { MenuItem, MenuItemType } from '../lib/types';
import { FoodImage } from './FoodImage';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface AdminMenuFormValues {
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: string;
  image_path: string | null;
  item_type: MenuItemType;
  prep_time_minutes: string;
  description: string;
  out_of_stock: boolean;
}

const EMPTY_FORM: AdminMenuFormValues = {
  name_en: '',
  name_hi: '',
  category_en: '',
  category_hi: '',
  price: '',
  image_path: null,
  item_type: 'ready_to_serve',
  prep_time_minutes: '0',
  description: '',
  out_of_stock: false,
};

interface AdminMenuTabProps {
  items: MenuItem[];
  isLoading: boolean;
  errorMessage: string | null;
  canSeedMenu?: boolean;
  isSeedingMenu?: boolean;
  togglingItemId?: string | null;
  onSeedMenu?: () => Promise<void>;
  onCreateItem: (payload: {
    name_en: string;
    name_hi: string;
    category_en: string;
    category_hi: string;
    price: number;
    image_path?: string | null;
    is_available: boolean;
    out_of_stock?: boolean;
    item_type?: MenuItemType;
    prep_time_minutes?: number;
    description?: string;
  }) => Promise<boolean>;
  onUpdateItem: (
    itemId: string,
    payload: {
      name_en?: string;
      name_hi?: string;
      category_en?: string;
      category_hi?: string;
      price?: number;
      image_path?: string | null;
      is_available?: boolean;
      out_of_stock?: boolean;
      is_active?: boolean;
      item_type?: MenuItemType;
      prep_time_minutes?: number;
      description?: string;
    }
  ) => Promise<boolean>;
  onToggleOutOfStock?: (item: MenuItem, nextOutOfStock: boolean) => Promise<boolean>;
  onUploadImage: (file: File) => Promise<string>;
  onPickImageFromDrive?: () => Promise<{ image_path: string; driveFileName: string } | null>;
}

export function AdminMenuTab({
  items,
  isLoading,
  errorMessage,
  canSeedMenu = false,
  isSeedingMenu = false,
  togglingItemId = null,
  onSeedMenu,
  onCreateItem,
  onUpdateItem,
  onToggleOutOfStock,
  onUploadImage,
  onPickImageFromDrive,
}: AdminMenuTabProps) {
  const { t, language } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [form, setForm] = useState<AdminMenuFormValues>(EMPTY_FORM);
  const [userTouchedType, setUserTouchedType] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isPickingFromDrive, setIsPickingFromDrive] = useState(false);
  const [driveFileName, setDriveFileName] = useState<string | null>(null);

  function startEdit(item: MenuItem) {
    setEditingItemId(item.id);
    setUserTouchedType(true);
    const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
    setForm({
      name_en: item.name_en,
      name_hi: item.name_hi,
      category_en: item.category_en,
      category_hi: item.category_hi,
      price: String(item.price),
      image_path: item.image_path ?? null,
      item_type: item.item_type,
      prep_time_minutes: String(item.item_type === 'made_to_order' ? item.prep_time_minutes || 10 : 0),
      description: item.description ?? '',
      out_of_stock: isOutOfStock,
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setValidationError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    setEditingItemId(null);
    setUserTouchedType(false);
    setForm(EMPTY_FORM);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setValidationError(null);
  }

  function handleNameEnChange(value: string) {
    setForm((prev) => {
      if (!editingItemId && !userTouchedType && value.trim().length >= 3) {
        const inferred = inferMenuItemMeta(value);
        return {
          ...prev,
          name_en: value,
          item_type: inferred.item_type,
          prep_time_minutes: String(inferred.prep_time_minutes),
        };
      }
      return { ...prev, name_en: value };
    });
  }

  function handleItemTypeChange(nextType: MenuItemType) {
    setUserTouchedType(true);
    setForm((prev) => {
      const currentPrep = Number(prev.prep_time_minutes);
      const nextPrep =
        nextType === 'ready_to_serve'
          ? '0'
          : Number.isFinite(currentPrep) && currentPrep > 0
            ? String(currentPrep)
            : String(inferMenuItemMeta(prev.name_en).prep_time_minutes || 10);
      return {
        ...prev,
        item_type: nextType,
        prep_time_minutes: nextPrep,
      };
    });
  }

  async function handleImageFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setValidationError(null);
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setValidationError(t('imageTypeError'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setValidationError(t('imageTooLargeError'));
      return;
    }

    setIsUploadingImage(true);
    setDriveFileName(null);
    try {
      const uploadedPath = await onUploadImage(file);
      setForm((prev) => ({ ...prev, image_path: uploadedPath }));
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : t('errorGeneric'));
    } finally {
      setIsUploadingImage(false);
    }
  }

  async function handleDrivePick() {
    if (!onPickImageFromDrive) return;
    setValidationError(null);
    setIsPickingFromDrive(true);
    try {
      const result = await onPickImageFromDrive();
      if (result) {
        setForm((prev) => ({ ...prev, image_path: result.image_path }));
        setDriveFileName(result.driveFileName);
      }
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : t('drivePickerError'));
    } finally {
      setIsPickingFromDrive(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const priceNum = Number(form.price);
    const parsedPrep =
      form.item_type === 'made_to_order' ? Math.round(Number(form.prep_time_minutes)) : 0;

    if (
      !form.name_en.trim() ||
      !form.name_hi.trim() ||
      !form.category_en.trim() ||
      !form.category_hi.trim() ||
      !Number.isFinite(priceNum) ||
      priceNum < 0 ||
      (form.item_type === 'made_to_order' && (!Number.isFinite(parsedPrep) || parsedPrep < 1 || parsedPrep > 180))
    ) {
      setValidationError(t('adminMenuValidationError'));
      return;
    }

    setIsSaving(true);
    try {
      const isAvailable = !form.out_of_stock;
      const payload = {
        name_en: form.name_en.trim(),
        name_hi: form.name_hi.trim(),
        category_en: form.category_en.trim(),
        category_hi: form.category_hi.trim(),
        price: priceNum,
        image_path: form.image_path,
        is_available: isAvailable,
        out_of_stock: form.out_of_stock,
        item_type: form.item_type,
        prep_time_minutes: form.item_type === 'made_to_order' ? parsedPrep : 0,
        description: form.description.trim().slice(0, 300),
      };

      const ok =
        editingItemId !== null
          ? await onUpdateItem(editingItemId, payload)
          : await onCreateItem(payload);

      if (ok) {
        setEditingItemId(null);
        setUserTouchedType(false);
        setForm(EMPTY_FORM);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 3000);
      }
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('adminMenuTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('adminMenuHelper')}</p>
      </div>

      {(errorMessage || validationError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{validationError ?? errorMessage}</span>
        </div>
      )}

      {savedNotice && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#17378C]/25 bg-[#E9EFFB] text-sm font-semibold text-[#17378C]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('adminMenuSaved')}</span>
        </div>
      )}

      {!isLoading && items.length === 0 && canSeedMenu && onSeedMenu && (
        <div className="bg-[#E9EFFB] border border-[#CFD9F2] rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <p className="text-sm font-medium text-[#17378C]">{t('seedMenuHint')}</p>
          <button
            type="button"
            disabled={isSeedingMenu}
            onClick={() => void onSeedMenu()}
            className="min-h-[44px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSeedingMenu ? t('seedingMenu') : t('seedMenuButton')}
          </button>
        </div>
      )}

      {/* Add / Edit Menu Item Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-5"
      >
        <h2 className="text-base font-bold text-[#17378C]">
          {editingItemId !== null ? t('adminEditItemHeading') : t('adminAddItemHeading')}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="menu-name-en" className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldNameEn')}
            </label>
            <input
              id="menu-name-en"
              type="text"
              value={form.name_en}
              onChange={(e) => handleNameEnChange(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          <div>
            <label htmlFor="menu-name-hi" className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldNameHi')}
            </label>
            <input
              id="menu-name-hi"
              type="text"
              value={form.name_hi}
              onChange={(e) => setForm((f) => ({ ...f, name_hi: e.target.value }))}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          <div>
            <label htmlFor="menu-price" className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldPrice')}
            </label>
            <input
              id="menu-price"
              type="number"
              min={0}
              step="1"
              value={form.price}
              onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm tabular-nums bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          <div>
            <label htmlFor="menu-cat-en" className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldCategoryEn')}
            </label>
            <input
              id="menu-cat-en"
              type="text"
              value={form.category_en}
              onChange={(e) => setForm((f) => ({ ...f, category_en: e.target.value }))}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          <div>
            <label htmlFor="menu-cat-hi" className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldCategoryHi')}
            </label>
            <input
              id="menu-cat-hi"
              type="text"
              value={form.category_hi}
              onChange={(e) => setForm((f) => ({ ...f, category_hi: e.target.value }))}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          {/* Out of Stock Status toggle */}
          <div>
            <span className="block text-xs font-semibold text-[#1B243B] mb-1">
              {t('fieldOutOfStock')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={form.out_of_stock}
              onClick={() => setForm((f) => ({ ...f, out_of_stock: !f.out_of_stock }))}
              className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border inline-flex items-center justify-between gap-2 text-xs font-bold cursor-pointer transition-colors ${
                form.out_of_stock
                  ? 'bg-[#FDF4F3] border-[#C03B2B]/40 text-[#A32A1C]'
                  : 'bg-[#EEF6F2] border-[#1B6B4A]/30 text-[#14583B]'
              }`}
            >
              <span>
                {t('outOfStockLabel')}: {form.out_of_stock ? t('toggleOn') : t('toggleOff')}
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  form.out_of_stock ? 'bg-[#C03B2B]' : 'bg-[#1B6B4A]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                    form.out_of_stock ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          </div>
        </div>

        {/* Item Type (Ready to Serve / Made to Order) + Standard Preparation Time */}
        <div className="pt-3 border-t border-[#E4DDD0] grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 space-y-2">
            <span className="block text-xs font-semibold text-[#1B243B]">{t('fieldItemType')}</span>
            <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label={t('fieldItemType')}>
              <button
                type="button"
                role="radio"
                aria-checked={form.item_type === 'ready_to_serve'}
                onClick={() => handleItemTypeChange('ready_to_serve')}
                className={`min-h-[46px] px-3.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  form.item_type === 'ready_to_serve'
                    ? 'bg-[#EEF6F2] border-[#1B6B4A] text-[#14583B]'
                    : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#EEF6F2]/50'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('badgeReadyToServe')}</span>
                </span>
                <span className="block text-[11px] opacity-80 mt-0.5">0–2 min · Instant</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={form.item_type === 'made_to_order'}
                onClick={() => handleItemTypeChange('made_to_order')}
                className={`min-h-[46px] px-3.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  form.item_type === 'made_to_order'
                    ? 'bg-[#FFF9ED] border-[#B36A0B] text-[#8C5308]'
                    : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#FFF9ED]/60'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('badgeMadeToOrder')}</span>
                </span>
                <span className="block text-[11px] opacity-80 mt-0.5">Freshly prepared</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-2">
            <label htmlFor="menu-prep-time" className="block text-xs font-semibold text-[#1B243B]">
              {t('fieldPrepTime')}
            </label>
            {form.item_type === 'ready_to_serve' ? (
              <div className="min-h-[46px] px-3.5 py-2 rounded-xl bg-[#EEF6F2] border border-[#1B6B4A]/25 text-xs font-semibold text-[#14583B] flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('fieldPrepTimeInstantHint')}</span>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  id="menu-prep-time"
                  type="number"
                  min={1}
                  max={180}
                  step="1"
                  value={form.prep_time_minutes}
                  onChange={(e) => {
                    setUserTouchedType(true);
                    setForm((f) => ({ ...f, prep_time_minutes: e.target.value }));
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm tabular-nums bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C]"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[#5A6275]">
                    {t('quickPrepPresets')}
                  </span>
                  {DEFAULT_MADE_TO_ORDER_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setUserTouchedType(true);
                        setForm((f) => ({ ...f, prep_time_minutes: String(preset.minutes) }));
                      }}
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFF9ED] border border-[#E5A11E]/40 text-[#8C5308] hover:bg-[#FFF1D6] cursor-pointer tabular-nums"
                    >
                      {preset.label} ({preset.minutes}m)
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#5A6275]">{t('fieldPrepTimeHint')}</p>
              </div>
            )}
          </div>
        </div>

        {/* Optional Description */}
        <div>
          <label htmlFor="menu-description" className="block text-xs font-semibold text-[#1B243B] mb-1">
            {t('fieldDescription')}
          </label>
          <textarea
            id="menu-description"
            rows={2}
            maxLength={300}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            placeholder={t('fieldDescriptionPlaceholder')}
            className="w-full px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl focus:outline-none focus:bg-white focus:border-[#17378C] resize-y"
          />
        </div>

        {/* Dish Photo Upload & 4:3 Preview */}
        <div className="pt-3 border-t border-[#E4DDD0] flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-32 shrink-0">
            <FoodImage
              src={form.image_path}
              alt={language === 'hi' ? form.name_hi || form.name_en || t('fieldImage') : form.name_en || form.name_hi || t('fieldImage')}
            />
          </div>

          <div className="flex-1 space-y-2">
            <label htmlFor="menu-image-upload" className="block text-xs font-semibold text-[#1B243B]">
              {t('fieldImage')}
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="menu-image-upload"
                className={`min-h-[40px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors ${
                  isUploadingImage ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                }`}
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isUploadingImage ? t('imageUploading') : t('fieldImage')}</span>
              </label>
              <input
                ref={fileInputRef}
                id="menu-image-upload"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={isUploadingImage || isPickingFromDrive || isSaving}
                onChange={(e) => void handleImageFileChange(e)}
                className="sr-only"
              />
              {onPickImageFromDrive && (
                <button
                  type="button"
                  disabled={isUploadingImage || isPickingFromDrive || isSaving}
                  onClick={() => void handleDrivePick()}
                  className="min-h-[40px] px-4 py-2 rounded-full border border-[#17378C]/25 bg-white hover:bg-[#E9EFFB] disabled:opacity-60 text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isPickingFromDrive ? t('pickingFromDrive') : t('pickFromDriveButton')}</span>
                </button>
              )}
              {form.image_path && (
                <button
                  type="button"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, image_path: null }));
                    setDriveFileName(null);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-full border border-[#C03B2B]/30 bg-white hover:bg-[#C03B2B]/5 text-xs font-semibold text-[#C03B2B] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('imageRemoveButton')}</span>
                </button>
              )}
            </div>
            {driveFileName && (
              <p className="text-xs font-medium text-[#17378C]">
                {t('driveFileSelectedLabel')}: {driveFileName}
              </p>
            )}
            <p className="text-xs text-[#5A6275]">{t('imageUploadHint')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={isSaving || isUploadingImage || isPickingFromDrive}
            className="min-h-[44px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            {editingItemId !== null ? (
              <Save className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Plus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{editingItemId !== null ? t('adminSaveChanges') : t('adminAddButton')}</span>
          </button>

          {editingItemId !== null && (
            <button
              type="button"
              onClick={cancelEdit}
              className="min-h-[44px] px-5 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#1B243B] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              <span>{t('adminCancelEdit')}</span>
            </button>
          )}
        </div>
      </form>

      {/* Menu Table */}
      <div className="bg-white border border-[#E4DDD0] rounded-3xl overflow-hidden">
        {isLoading && items.length === 0 ? (
          <div className="p-6 text-sm text-[#5A6275]">{t('loading')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E4DDD0] bg-[#FAF7F0] text-xs font-bold text-[#5A6275]">
                  <th className="py-3 px-4 w-16">{t('fieldPhotoCol')}</th>
                  <th className="py-3 px-4">{t('fieldNameEn')}</th>
                  <th className="py-3 px-4">{t('colItemType')}</th>
                  <th className="py-3 px-4">{t('fieldCategoryEn')}</th>
                  <th className="py-3 px-4 text-right">{t('fieldPrice')}</th>
                  <th className="py-3 px-4 text-center">{t('colStockToggle')}</th>
                  <th className="py-3 px-4 text-right">{t('adminEditButton')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DDD0]">
                {items.map((item) => {
                  const isHidden = item.is_active === 0;
                  const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
                  const isMadeToOrder = item.item_type === 'made_to_order';
                  const isBusy = togglingItemId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className={
                        isHidden
                          ? 'bg-[#F3EFE6] opacity-75'
                          : isOutOfStock
                            ? 'bg-[#FDF4F3]/70'
                            : 'hover:bg-[#FAF7F0]/70'
                      }
                    >
                      <td className="py-2.5 px-4">
                        <div className="w-10">
                          <FoodImage
                            src={item.image_path}
                            alt={language === 'hi' ? item.name_hi : item.name_en}
                            compact
                            dimmed={isOutOfStock}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#1B243B]">
                          {item.name_en}
                          {isHidden && (
                            <span className="ml-2 text-xs font-semibold text-[#C03B2B]">
                              ({t('adminHiddenLabel')})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#5A6275]">{item.name_hi}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              isMadeToOrder
                                ? 'bg-[#FFF5DF] text-[#8C5308]'
                                : 'bg-[#EEF6F2] text-[#14583B]'
                            }`}
                          >
                            {isMadeToOrder ? (
                              <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {isMadeToOrder ? t('badgeMadeToOrder') : t('badgeReadyToServe')}
                            </span>
                          </span>
                          <p className="text-[11px] text-[#5A6275] tabular-nums">
                            {formatPrepTimeBadge(item.item_type, item.prep_time_minutes, language)}
                          </p>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#5A6275] text-xs">
                        {item.category_en} / {item.category_hi}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-[#17378C] tabular-nums">
                        ₹{item.price}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isOutOfStock}
                          aria-label={`${item.name_en} — ${t('outOfStockLabel')}`}
                          disabled={isBusy}
                          onClick={() => {
                            if (onToggleOutOfStock) {
                              void onToggleOutOfStock(item, !isOutOfStock);
                            } else {
                              void onUpdateItem(item.id, {
                                is_available: isOutOfStock,
                                out_of_stock: !isOutOfStock,
                              });
                            }
                          }}
                          className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors ${
                            isOutOfStock
                              ? 'bg-[#C03B2B] border-[#C03B2B] text-white'
                              : 'bg-[#EEF6F2] border-[#1B6B4A]/30 text-[#14583B] hover:bg-[#DCF0E6]'
                          }`}
                        >
                          <span>
                            {isOutOfStock
                              ? `${t('outOfStockBadge')} (${t('toggleOn')})`
                              : `${t('filterInStock')} (${t('toggleOff')})`}
                          </span>
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            className="min-h-[36px] px-3.5 py-1 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('adminEditButton')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void onUpdateItem(item.id, { is_active: isHidden })}
                            className="min-h-[36px] px-3.5 py-1 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#1B243B] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {isHidden ? (
                              <>
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('adminShowButton')}</span>
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('adminHideButton')}</span>
                              </>
                            )}
                          </button>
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
