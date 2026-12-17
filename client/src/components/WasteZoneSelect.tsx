// Reusable canteen/waste-area selector for Waste Collector zone assignment (matches Admin/Staff waste areas + optional custom zone).

import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { CanteenLocation } from '../lib/types';
import { DEFAULT_CANTEEN_OPTIONS } from '../lib/wasteClient';

const ALL_CANTEENS_VALUE = 'All Campus Canteens';
const CUSTOM_SENTINEL = '__custom__';

interface WasteZoneSelectProps {
  id?: string;
  value: string;
  onChange: (nextZone: string) => void;
  canteens?: CanteenLocation[];
  accent?: 'blue' | 'green';
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}

export function WasteZoneSelect({
  id,
  value,
  onChange,
  canteens,
  accent = 'blue',
  compact = false,
  disabled = false,
  ariaLabel,
}: WasteZoneSelectProps) {
  const { t } = useLanguage();

  const effectiveCanteens = useMemo(() => {
    const list = canteens && canteens.length > 0 ? canteens : DEFAULT_CANTEEN_OPTIONS;
    return list.filter((c) => c.is_active === 1);
  }, [canteens]);

  const knownValues = useMemo(() => {
    const set = new Set<string>(effectiveCanteens.map((c) => c.name));
    set.add(ALL_CANTEENS_VALUE);
    return set;
  }, [effectiveCanteens]);

  const trimmed = value.trim();
  const matchesKnown = trimmed === '' || knownValues.has(trimmed);
  const [isCustomOpen, setIsCustomOpen] = useState<boolean>(() => Boolean(trimmed && !matchesKnown));

  useEffect(() => {
    if (trimmed && !knownValues.has(trimmed)) {
      setIsCustomOpen(true);
    } else if (trimmed && knownValues.has(trimmed)) {
      setIsCustomOpen(false);
    }
  }, [trimmed, knownValues]);

  const selectValue = isCustomOpen
    ? CUSTOM_SENTINEL
    : matchesKnown
      ? trimmed
      : CUSTOM_SENTINEL;

  const focusClass =
    accent === 'green' ? 'focus:border-[#1B6B4A] focus:ring-1 focus:ring-[#1B6B4A]' : 'focus:border-[#17378C] focus:ring-1 focus:ring-[#17378C]';
  const sizeClass = compact ? 'min-h-[38px] px-2.5 py-1.5 text-xs rounded-xl' : 'min-h-[44px] px-3 py-2 text-sm rounded-xl';

  return (
    <div className="space-y-2">
      <select
        id={id}
        aria-label={ariaLabel}
        disabled={disabled}
        value={selectValue}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === CUSTOM_SENTINEL) {
            setIsCustomOpen(true);
            if (knownValues.has(value.trim())) {
              onChange('');
            }
          } else {
            setIsCustomOpen(false);
            onChange(picked);
          }
        }}
        className={`w-full ${sizeClass} bg-[#FAF7F0] border border-[#E4DDD0] text-[#1B243B] focus:outline-none focus:bg-white disabled:opacity-60 ${focusClass}`}
      >
        <option value="">{t('collectorZoneSelectPlaceholder')}</option>
        {effectiveCanteens.map((c) => (
          <option key={c.id} value={c.name}>
            {c.location ? `${c.name} — ${c.location}` : c.name}
          </option>
        ))}
        <option value={ALL_CANTEENS_VALUE}>{t('collectorZoneAllCanteensOption')}</option>
        <option value={CUSTOM_SENTINEL}>{t('collectorZoneCustomOption')}</option>
      </select>

      {isCustomOpen && (
        <input
          type="text"
          maxLength={80}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('collectorZonePlaceholder')}
          className={`w-full ${sizeClass} bg-[#FAF7F0] border border-[#E4DDD0] text-[#1B243B] placeholder:text-[#8E96A8] focus:outline-none focus:bg-white disabled:opacity-60 ${focusClass}`}
        />
      )}
    </div>
  );
}
