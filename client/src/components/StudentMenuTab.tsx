// Student menu view divided into two clearly separated sections:
// Section A: Ready to Serve (Instant Items) and Section B: Made to Order (Preparation Required),
// with Out of Stock badges, live preparation times, and an accessible Item Details modal.

import {
  AlertCircle,
  Clock,
  Flame,
  Info,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { MenuItem, MenuItemType } from '../lib/types';
import { FoodImage } from './FoodImage';

interface StudentMenuTabProps {
  items: MenuItem[];
  isLoading: boolean;
  error: string | null;
  cartQuantities: Record<string, number>;
  showGuide: boolean;
  animateCards?: boolean;
  cartBumpTick?: number;
  onDismissGuide: () => void;
  onAddItem: (item: MenuItem) => void;
  onChangeQuantity: (itemId: string, delta: number) => void;
  onGoToCart: () => void;
}

type SectionFilter = 'ALL' | MenuItemType;

export function StudentMenuTab({
  items,
  isLoading,
  error,
  cartQuantities,
  showGuide,
  animateCards = false,
  cartBumpTick = 0,
  onDismissGuide,
  onAddItem,
  onChangeQuantity,
  onGoToCart,
}: StudentMenuTabProps) {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedSection, setSelectedSection] = useState<SectionFilter>('ALL');
  const [detailItemId, setDetailItemId] = useState<string | null>(null);

  // Always resolve the live item from props so real-time Out of Stock toggles reflect inside an open modal.
  const detailItem = useMemo(
    () => (detailItemId ? items.find((item) => item.id === detailItemId) ?? null : null),
    [items, detailItemId]
  );

  // Close Item Details modal on Escape key.
  useEffect(() => {
    if (!detailItem) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDetailItemId(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailItem]);

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.category_en)) {
        map.set(item.category_en, language === 'hi' ? item.category_hi : item.category_en);
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [items, language]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedSection !== 'ALL' && item.item_type !== selectedSection) {
        return false;
      }
      if (selectedCategory !== 'ALL' && item.category_en !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_hi.toLowerCase().includes(q) ||
        item.category_en.toLowerCase().includes(q) ||
        item.category_hi.toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, selectedCategory, selectedSection]);

  const readyToServeItems = useMemo(
    () => filteredItems.filter((item) => item.item_type === 'ready_to_serve'),
    [filteredItems]
  );

  const madeToOrderItems = useMemo(
    () => filteredItems.filter((item) => item.item_type === 'made_to_order'),
    [filteredItems]
  );

  const totalReadyCount = useMemo(
    () => items.filter((item) => item.item_type === 'ready_to_serve').length,
    [items]
  );

  const totalMadeCount = useMemo(
    () => items.filter((item) => item.item_type === 'made_to_order').length,
    [items]
  );

  const totalCartCount = Object.values(cartQuantities).reduce((sum, qty) => sum + qty, 0);
  const totalCartAmount = items.reduce(
    (sum, item) => sum + (cartQuantities[item.id] ?? 0) * item.price,
    0
  );

  // Pick one signature available dish with photo for a compact editorial spotlight when browsing "All" with no search query.
  const spotlightItem = useMemo(() => {
    if (searchQuery.trim() || selectedCategory !== 'ALL' || selectedSection !== 'ALL') return null;
    return (
      items.find(
        (item) => item.is_available === 1 && !item.out_of_stock && item.image_path
      ) ?? null
    );
  }, [items, searchQuery, selectedCategory, selectedSection]);

  function renderDishCard(item: MenuItem, cardIndex: number) {
    const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
    const isMadeToOrder = item.item_type === 'made_to_order';
    const qty = cartQuantities[item.id] ?? 0;
    const displayName = language === 'hi' ? item.name_hi : item.name_en;
    const categoryLabel = language === 'hi' ? item.category_hi : item.category_en;
    const entranceClass =
      animateCards && cardIndex < 8
        ? `mealo-card-enter mealo-stagger-${cardIndex}`
        : '';

    return (
      <article
        key={item.id}
        className={`border rounded-2xl overflow-hidden flex flex-col justify-between transition-all duration-200 ${entranceClass} ${
          isOutOfStock
            ? 'bg-[#EFEAE0] border-[#DFD8CC]'
            : 'bg-white border-[#E4DDD0] hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(23,55,140,0.08)]'
        }`}
      >
        {/* Clickable image opens Item Details modal */}
        <button
          type="button"
          onClick={() => setDetailItemId(item.id)}
          aria-label={`${displayName} — ${t('viewDetailsButton')}`}
          className="relative text-left block w-full cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17378C]"
        >
          <FoodImage
            src={item.image_path}
            alt={displayName}
            dimmed={isOutOfStock}
            overlayLabel={isOutOfStock ? t('outOfStockBadge') : undefined}
            frameless
          />
          {/* Top-left Item Type badge */}
          <span
            className={`absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 shadow-sm ${
              isMadeToOrder
                ? 'bg-[#FFF5DF] text-[#8C5308] border border-[#E5A11E]/50'
                : 'bg-[#DCF0E6] text-[#14583B] border border-[#1B6B4A]/30'
            }`}
          >
            {isMadeToOrder ? (
              <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
            ) : (
              <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
            )}
            <span>{isMadeToOrder ? t('badgeMadeToOrder') : t('badgeReadyToServe')}</span>
          </span>

          {/* Top-right Out of Stock badge when unavailable */}
          {isOutOfStock && (
            <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#C03B2B] text-white shadow-sm">
              {t('outOfStockBadge')}
            </span>
          )}
        </button>

        <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailItemId(item.id)}
                className="text-left min-w-0 flex-1 cursor-pointer group"
              >
                <h3
                  className={`text-sm sm:text-base font-semibold leading-snug line-clamp-2 group-hover:text-[#17378C] transition-colors ${
                    isOutOfStock ? 'text-[#5A6275]' : 'text-[#1B243B]'
                  }`}
                >
                  {displayName}
                </h3>
                <p className="text-[11px] font-medium text-[#5A6275] mt-0.5 truncate">
                  {categoryLabel}
                </p>
              </button>
              <p
                className={`text-sm sm:text-base font-bold tabular-nums shrink-0 ${
                  isOutOfStock ? 'text-[#5A6275]' : 'text-[#17378C]'
                }`}
              >
                ₹{item.price}
              </p>
            </div>

            {/* Estimated Preparation Time indicator */}
            <div className="flex items-center justify-between gap-2">
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg ${
                  isOutOfStock
                    ? 'bg-[#E5DFD3] text-[#5A6275]'
                    : isMadeToOrder
                      ? 'bg-[#FFF9ED] text-[#8C5308] border border-[#E5A11E]/35'
                      : 'bg-[#EEF6F2] text-[#1B6B4A] border border-[#1B6B4A]/20'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  {isMadeToOrder
                    ? `${t('prepTimeApproxPrefix')} ~${item.prep_time_minutes} ${t('prepTimeMinutesSuffix')}`
                    : t('prepTimeInstantShort')}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setDetailItemId(item.id)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#17378C] hover:underline shrink-0 cursor-pointer px-1.5 py-1 rounded-lg"
              >
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('viewDetailsButton')}</span>
              </button>
            </div>

            {item.description && !isOutOfStock && (
              <p className="text-xs text-[#5A6275] line-clamp-2 leading-relaxed">
                {item.description}
              </p>
            )}

            {isOutOfStock && (
              <p className="text-xs font-medium text-[#A32A1C] inline-flex items-start gap-1.5 bg-[#FDECEC] border border-[#C03B2B]/25 rounded-xl px-2.5 py-1.5 w-full">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('itemCurrentlyUnavailableMsg')}</span>
              </p>
            )}
          </div>

          {isOutOfStock ? (
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="w-full min-h-[44px] px-4 py-2 rounded-full border border-[#D4CCC0] bg-[#E6E0D4] text-[#5A6275] text-xs font-bold whitespace-nowrap cursor-not-allowed"
            >
              {t('outOfStockBadge')}
            </button>
          ) : qty > 0 ? (
            <div className="w-full min-h-[44px] inline-flex items-center justify-between rounded-full bg-[#17378C] text-white px-1">
              <button
                type="button"
                onClick={() => onChangeQuantity(item.id, -1)}
                aria-label={`${t('decreaseQty')}: ${displayName}`}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-white hover:bg-white/15 rounded-full transition-colors cursor-pointer"
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              <span
                key={qty}
                className="px-2 text-sm font-bold tabular-nums text-center mealo-qty-fade"
              >
                {qty}
              </span>
              <button
                type="button"
                onClick={() => onChangeQuantity(item.id, 1)}
                aria-label={`${t('increaseQty')}: ${displayName}`}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-white hover:bg-white/15 rounded-full transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onAddItem(item)}
              className="w-full min-h-[44px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] active:scale-95 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-[transform,background-color] duration-150 ease-out whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{t('addButton')}</span>
            </button>
          )}
        </div>
      </article>
    );
  }

  let linearCardIndex = 0;

  return (
    <div className="space-y-6">
      {/* Editorial Cobalt Header & Cart Trigger */}
      <section className="bg-[#17378C] text-white rounded-3xl p-5 sm:p-7 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="space-y-1.5 max-w-xl">
          <p className="font-script text-2xl text-[#E5A11E] leading-none">{t('tagline')}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
            {t('studentTitle')}
          </h1>
          <p className="text-sm text-white/80">{t('studentHelper')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {spotlightItem && (
            <div className="hidden lg:flex items-center gap-3 bg-white/10 border border-white/15 rounded-2xl p-2.5 pr-3.5">
              <div className="w-16 shrink-0">
                <FoodImage
                  src={spotlightItem.image_path}
                  alt={language === 'hi' ? spotlightItem.name_hi : spotlightItem.name_en}
                  compact
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate max-w-[140px]">
                  {language === 'hi' ? spotlightItem.name_hi : spotlightItem.name_en}
                </p>
                <p className="text-xs font-bold text-[#E5A11E] tabular-nums">
                  ₹{spotlightItem.price}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onAddItem(spotlightItem)}
                className="min-h-[38px] px-3 py-1.5 rounded-full bg-white text-[#17378C] hover:bg-[#FAF7F0] active:scale-95 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-[transform,background-color] duration-150 ease-out"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('addButton')}</span>
              </button>
            </div>
          )}

          {totalCartCount > 0 && (
            <button
              type="button"
              onClick={onGoToCart}
              className="min-h-[46px] px-5 py-2.5 rounded-full bg-[#E5A11E] hover:bg-[#D18F14] text-[#1B243B] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span
                key={cartBumpTick}
                className={`inline-flex items-center gap-2 ${cartBumpTick ? 'mealo-cart-bump' : ''}`}
              >
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                <span>
                  {t('viewCartCta')} · {totalCartCount} · ₹{totalCartAmount}
                </span>
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Dismissible 3-step guide */}
      {showGuide && (
        <section
          aria-label={t('howItWorksTitle')}
          className="bg-[#E9EFFB] border border-[#CFD9F2] rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div>
            <p className="text-xs font-bold text-[#17378C] mb-1">{t('howItWorksTitle')}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-[#1B243B]">
              <span>{t('howItWorksStep1')}</span>
              <span aria-hidden="true" className="text-[#5A6275]">·</span>
              <span>{t('howItWorksStep2')}</span>
              <span aria-hidden="true" className="text-[#5A6275]">·</span>
              <span>{t('howItWorksStep3')}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissGuide}
            className="self-start sm:self-center min-h-[38px] px-3.5 py-1.5 rounded-full bg-white border border-[#CFD9F2] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1 hover:bg-[#FAF7F0] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('dismissGuide')}</span>
          </button>
        </section>
      )}

      {/* Search Box + Section Switcher + Category Filter Chips */}
      <div className="space-y-3">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#5A6275] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="w-full min-h-[46px] pl-11 pr-20 py-2.5 bg-white border border-[#E4DDD0] rounded-full text-sm text-[#1B243B] placeholder:text-[#5A6275]/70 focus:outline-none focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 px-3 py-1.5 text-xs font-semibold text-[#17378C] hover:bg-[#E9EFFB] rounded-full cursor-pointer"
            >
              {t('clearSearch')}
            </button>
          )}
        </div>

        {/* Two-Section Quick Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={selectedSection === 'ALL'}
            onClick={() => setSelectedSection('ALL')}
            className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-bold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              selectedSection === 'ALL'
                ? 'bg-[#17378C] border-[#17378C] text-white'
                : 'bg-white border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
            }`}
          >
            <span>{t('sectionFilterAll')}</span>
            <span className="opacity-75 tabular-nums">({items.length})</span>
          </button>

          <button
            type="button"
            aria-pressed={selectedSection === 'ready_to_serve'}
            onClick={() => setSelectedSection('ready_to_serve')}
            className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-bold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              selectedSection === 'ready_to_serve'
                ? 'bg-[#1B6B4A] border-[#1B6B4A] text-white'
                : 'bg-[#EEF6F2] border-[#1B6B4A]/30 text-[#14583B] hover:bg-[#DCF0E6]'
            }`}
          >
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('sectionFilterReady')}</span>
            <span className="opacity-80 tabular-nums">({totalReadyCount})</span>
          </button>

          <button
            type="button"
            aria-pressed={selectedSection === 'made_to_order'}
            onClick={() => setSelectedSection('made_to_order')}
            className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-bold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              selectedSection === 'made_to_order'
                ? 'bg-[#B36A0B] border-[#B36A0B] text-white'
                : 'bg-[#FFF9ED] border-[#E5A11E]/50 text-[#8C5308] hover:bg-[#FFF1D6]'
            }`}
          >
            <Flame className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('sectionFilterMade')}</span>
            <span className="opacity-80 tabular-nums">({totalMadeCount})</span>
          </button>
        </div>

        {/* Category Filter Chips */}
        {categories.length > 0 && (
          <nav
            aria-label={t('categoryFilterLabel')}
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              aria-pressed={selectedCategory === 'ALL'}
              onClick={() => setSelectedCategory('ALL')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'ALL'
                  ? 'bg-[#17378C] border-[#17378C] text-white'
                  : 'bg-white border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
              }`}
            >
              {t('allCategories')}
            </button>
            {categories.map((cat) => (
              <button
                key={cat.key}
                type="button"
                aria-pressed={selectedCategory === cat.key}
                onClick={() => setSelectedCategory(cat.key)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategory === cat.key
                    ? 'bg-[#17378C] border-[#17378C] text-white'
                    : 'bg-white border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </nav>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]">
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {[1, 2, 3, 4, 5, 6].map((slot) => (
            <div
              key={slot}
              className="bg-white border border-[#E4DDD0] rounded-2xl overflow-hidden animate-pulse"
            >
              <div className="aspect-[4/3] w-full bg-[#EFE8DA]" />
              <div className="p-4 space-y-2.5">
                <div className="h-4 w-3/4 bg-[#EFE8DA] rounded" />
                <div className="h-4 w-1/3 bg-[#EFE8DA] rounded" />
                <div className="h-11 w-full bg-[#EFE8DA] rounded-full mt-2" />
              </div>
            </div>
          ))}
        </div>
      ) : readyToServeItems.length === 0 && madeToOrderItems.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-6 text-sm text-[#5A6275]">
          {items.length === 0 ? t('menuEmpty') : t('menuEmptySearch')}
        </div>
      ) : (
        <div className="space-y-10">
          {/* SECTION A: READY TO SERVE (INSTANT ITEMS) */}
          {readyToServeItems.length > 0 && (
            <section
              aria-labelledby="section-ready-to-serve"
              className="space-y-4"
            >
              <div className="bg-[#EEF6F2] border border-[#1B6B4A]/25 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-xl bg-[#1B6B4A] text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Zap className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="section-ready-to-serve"
                        className="text-lg sm:text-xl font-bold text-[#14583B]"
                      >
                        {t('menuSectionReadyTitle')}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#1B6B4A] text-white">
                        {t('badgeReadyToServe')}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#14583B]/80 mt-0.5">
                      {t('menuSectionReadySubtitle')}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14583B] bg-white border border-[#1B6B4A]/20 rounded-full px-3 py-1.5 self-start sm:self-center shrink-0 tabular-nums">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('prepTimeInstant')}</span>
                  <span className="opacity-60">· {readyToServeItems.length}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                {readyToServeItems.map((item) => renderDishCard(item, linearCardIndex++))}
              </div>
            </section>
          )}

          {/* SECTION B: MADE TO ORDER (PREPARATION REQUIRED) */}
          {madeToOrderItems.length > 0 && (
            <section
              aria-labelledby="section-made-to-order"
              className="space-y-4"
            >
              <div className="bg-[#FFF9ED] border border-[#E5A11E]/45 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-xl bg-[#B36A0B] text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Flame className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="section-made-to-order"
                        className="text-lg sm:text-xl font-bold text-[#8C5308]"
                      >
                        {t('menuSectionMadeTitle')}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#B36A0B] text-white">
                        {t('badgeMadeToOrder')}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#7A4B0A]/85 mt-0.5">
                      {t('menuSectionMadeSubtitle')}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8C5308] bg-white border border-[#E5A11E]/40 rounded-full px-3 py-1.5 self-start sm:self-center shrink-0 tabular-nums">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{madeToOrderItems.length} · {t('badgeMadeToOrder')}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                {madeToOrderItems.map((item) => renderDishCard(item, linearCardIndex++))}
              </div>

              <p className="text-xs text-[#5A6275] inline-flex items-center gap-1.5 px-1">
                <Info className="w-3.5 h-3.5 shrink-0 text-[#8C5308]" aria-hidden="true" />
                <span>{t('prepTimeDisclaimer')}</span>
              </p>
            </section>
          )}
        </div>
      )}

      {/* ITEM DETAILS MODAL */}
      {detailItem && (() => {
        const isOutOfStock = Boolean(detailItem.out_of_stock) || detailItem.is_available === 0;
        const isMadeToOrder = detailItem.item_type === 'made_to_order';
        const displayName = language === 'hi' ? detailItem.name_hi : detailItem.name_en;
        const secondaryName = language === 'hi' ? detailItem.name_en : detailItem.name_hi;
        const categoryLabel = language === 'hi' ? detailItem.category_hi : detailItem.category_en;
        const qty = cartQuantities[detailItem.id] ?? 0;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="item-details-modal-title"
            className="fixed inset-0 z-50 bg-[#10182B]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setDetailItemId(null)}
          >
            <div
              className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E4DDD0] overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative">
                <FoodImage
                  src={detailItem.image_path}
                  alt={displayName}
                  dimmed={isOutOfStock}
                  overlayLabel={isOutOfStock ? t('outOfStockBadge') : undefined}
                  frameless
                />
                <button
                  type="button"
                  onClick={() => setDetailItemId(null)}
                  aria-label={t('closeModal')}
                  className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/95 hover:bg-white text-[#1B243B] flex items-center justify-center shadow-md cursor-pointer"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
                <span
                  className={`absolute top-3 left-3 px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 shadow-sm ${
                    isMadeToOrder
                      ? 'bg-[#FFF5DF] text-[#8C5308] border border-[#E5A11E]/50'
                      : 'bg-[#DCF0E6] text-[#14583B] border border-[#1B6B4A]/30'
                  }`}
                >
                  {isMadeToOrder ? (
                    <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isMadeToOrder ? t('badgeMadeToOrder') : t('badgeReadyToServe')}</span>
                </span>
              </div>

              <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#5A6275]">
                      {categoryLabel}
                    </p>
                    <h2
                      id="item-details-modal-title"
                      className="text-xl font-bold text-[#1B243B] mt-0.5"
                    >
                      {displayName}
                    </h2>
                    {secondaryName && secondaryName !== displayName && (
                      <p className="text-xs text-[#5A6275]">{secondaryName}</p>
                    )}
                  </div>
                  <p className="text-2xl font-bold text-[#17378C] tabular-nums shrink-0">
                    ₹{detailItem.price}
                  </p>
                </div>

                {/* Preparation Time Card */}
                <div
                  className={`rounded-2xl p-3.5 border ${
                    isMadeToOrder
                      ? 'bg-[#FFF9ED] border-[#E5A11E]/45 text-[#8C5308]'
                      : 'bg-[#EEF6F2] border-[#1B6B4A]/25 text-[#14583B]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {t('estimatedOrderPrepLabel')}:{' '}
                      {isMadeToOrder
                        ? `${t('orderApproxPrepPrefix')} ${detailItem.prep_time_minutes} ${t('orderApproxPrepSuffix')}`
                        : t('prepTimeInstant')}
                    </span>
                  </div>
                  {isMadeToOrder && (
                    <p className="text-xs opacity-85 mt-1">{t('prepTimeDisclaimer')}</p>
                  )}
                </div>

                {detailItem.description && (
                  <p className="text-sm text-[#1B243B] leading-relaxed">
                    {detailItem.description}
                  </p>
                )}

                {isOutOfStock && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-[#C03B2B]/35 bg-[#FDECEC] p-3.5 text-sm font-semibold text-[#A32A1C] flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-bold">{t('outOfStockBadge')}</p>
                      <p className="text-xs font-medium mt-0.5">
                        {t('itemCurrentlyUnavailableMsg')}
                      </p>
                    </div>
                  </div>
                )}

                <div className="pt-1 flex items-center gap-3">
                  {isOutOfStock ? (
                    <button
                      type="button"
                      disabled
                      className="flex-1 min-h-[46px] px-4 py-2.5 rounded-full border border-[#D4CCC0] bg-[#E6E0D4] text-[#5A6275] text-sm font-bold cursor-not-allowed"
                    >
                      {t('outOfStockBadge')}
                    </button>
                  ) : qty > 0 ? (
                    <div className="flex-1 min-h-[46px] inline-flex items-center justify-between rounded-full bg-[#17378C] text-white px-1.5">
                      <button
                        type="button"
                        onClick={() => onChangeQuantity(detailItem.id, -1)}
                        aria-label={`${t('decreaseQty')}: ${displayName}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-white/15 rounded-full cursor-pointer"
                      >
                        <Minus className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span className="text-sm font-bold tabular-nums">{qty}</span>
                      <button
                        type="button"
                        onClick={() => onChangeQuantity(detailItem.id, 1)}
                        aria-label={`${t('increaseQty')}: ${displayName}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-white/15 rounded-full cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAddItem(detailItem)}
                      className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {t('addButton')} · ₹{detailItem.price}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setDetailItemId(null)}
                    className="min-h-[46px] px-4 py-2.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-sm font-semibold text-[#1B243B] cursor-pointer"
                  >
                    {t('closeModal')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
