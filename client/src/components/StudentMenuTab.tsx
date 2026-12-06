// AI-assisted draft - reviewed by team
// Student menu view: cobalt editorial banner, rounded search & category filter chips, 2/3-column dish cards, and cobalt steppers.

import { Minus, Plus, Search, ShoppingBag, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { MenuItem } from '../lib/types';
import { FoodImage } from './FoodImage';

interface StudentMenuTabProps {
  items: MenuItem[];
  isLoading: boolean;
  error: string | null;
  cartQuantities: Record<number, number>;
  showGuide: boolean;
  animateCards?: boolean;
  cartBumpTick?: number;
  onDismissGuide: () => void;
  onAddItem: (item: MenuItem) => void;
  onChangeQuantity: (itemId: number, delta: number) => void;
  onGoToCart: () => void;
}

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
      if (selectedCategory !== 'ALL' && item.category_en !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_hi.toLowerCase().includes(q) ||
        item.category_en.toLowerCase().includes(q) ||
        item.category_hi.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, selectedCategory]);

  const groupedSections = useMemo(() => {
    const groups = new Map<string, { label: string; items: MenuItem[] }>();
    for (const item of filteredItems) {
      const key = item.category_en;
      const label = language === 'hi' ? item.category_hi : item.category_en;
      const group = groups.get(key) ?? { label, items: [] };
      group.items.push(item);
      groups.set(key, group);
    }
    return Array.from(groups.entries()).map(([key, group]) => ({ key, ...group }));
  }, [filteredItems, language]);

  const totalCartCount = Object.values(cartQuantities).reduce((sum, qty) => sum + qty, 0);
  const totalCartAmount = items.reduce(
    (sum, item) => sum + (cartQuantities[item.id] ?? 0) * item.price,
    0
  );

  // Pick one signature available dish with photo for a compact editorial spotlight when browsing "All" with no search query.
  const spotlightItem = useMemo(() => {
    if (searchQuery.trim() || selectedCategory !== 'ALL') return null;
    return items.find((item) => item.is_available === 1 && item.image_path) ?? null;
  }, [items, searchQuery, selectedCategory]);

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

      {/* Search Box + Category Filter Chips */}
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

        {categories.length > 0 && (
          <nav
            aria-label={t('categoryFilterLabel')}
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              aria-pressed={selectedCategory === 'ALL'}
              onClick={() => setSelectedCategory('ALL')}
              className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-4">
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
      ) : groupedSections.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-6 text-sm text-[#5A6275]">
          {items.length === 0 ? t('menuEmpty') : t('menuEmptySearch')}
        </div>
      ) : (
        <div className="space-y-8">
          {(() => {
            let linearCardIndex = 0;
            return groupedSections.map((section) => (
              <section key={section.key} aria-labelledby={`cat-${section.key}`}>
                <div className="flex items-baseline justify-between pb-2.5 mb-4 border-b border-[#E4DDD0]">
                  <h2
                    id={`cat-${section.key}`}
                    className="text-lg font-bold text-[#17378C]"
                  >
                    {section.label}
                  </h2>
                  <span className="text-xs font-medium text-[#5A6275] tabular-nums">
                    {section.items.length}
                  </span>
                </div>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-4">
                  {section.items.map((item) => {
                    const isSoldOut = item.is_available === 0;
                    const qty = cartQuantities[item.id] ?? 0;
                    const displayName = language === 'hi' ? item.name_hi : item.name_en;
                    const cardIndex = linearCardIndex++;
                    const entranceClass =
                      animateCards && cardIndex < 8
                        ? `mealo-card-enter mealo-stagger-${cardIndex}`
                        : '';

                    return (
                      <article
                        key={item.id}
                        className={`border rounded-2xl overflow-hidden flex flex-col justify-between transition-all duration-200 ${entranceClass} ${
                          isSoldOut
                            ? 'bg-[#EFEAE0] border-[#DFD8CC]'
                            : 'bg-white border-[#E4DDD0] hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(23,55,140,0.08)]'
                        }`}
                      >
                        <FoodImage
                          src={item.image_path}
                          alt={displayName}
                          dimmed={isSoldOut}
                          overlayLabel={isSoldOut ? t('soldOut') : undefined}
                          frameless
                        />

                        <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <h3
                              className={`text-sm sm:text-base font-semibold leading-snug line-clamp-2 ${
                                isSoldOut ? 'text-[#5A6275]' : 'text-[#1B243B]'
                              }`}
                            >
                              {displayName}
                            </h3>
                            <p
                              className={`text-sm sm:text-base font-bold tabular-nums shrink-0 ${
                                isSoldOut ? 'text-[#5A6275]' : 'text-[#17378C]'
                              }`}
                            >
                              ₹{item.price}
                            </p>
                          </div>

                          {isSoldOut ? (
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[44px] px-4 py-2 rounded-full border border-[#D4CCC0] bg-[#E6E0D4] text-[#5A6275] text-xs font-semibold whitespace-nowrap cursor-not-allowed"
                            >
                              {t('soldOut')}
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
                  })}
                </div>
              </section>
            ));
          })()}
        </div>
      )}
    </div>
  );
}
