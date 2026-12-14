// AI-assisted draft - reviewed by team
// Admin reports dashboard with date filter, status breakdown, top 5 items, waste summary, 7-day bar chart, and CSV export.

import { AlertCircle, Calendar, ClipboardCheck, Download, ExternalLink, FolderOpen, X } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { PickedDriveFile } from '../lib/googlePicker';
import type { AdminReportData, OrderStatus } from '../lib/types';
import { getWasteReasonLabelKey } from './StaffWasteTab';

interface AdminDashboardTabProps {
  report: AdminReportData | null;
  selectedDate: string;
  isLoading: boolean;
  errorMessage: string | null;
  pickedDriveFile?: PickedDriveFile | null;
  isPickingDrive?: boolean;
  onOpenDrivePicker?: () => void;
  onClearPickedDriveFile?: () => void;
  onDateChange: (nextDate: string) => void;
  onResetToday: () => void;
  onExportCsv: (kind: 'orders' | 'waste') => Promise<void>;
  openOrdersCount?: number;
  onOpenOrders?: () => void;
}

const STATUS_ROWS: Array<{
  status: OrderStatus;
  labelKey:
    | 'statusPendingPayment'
    | 'statusReceived'
    | 'statusPreparing'
    | 'statusReady'
    | 'statusCollected'
    | 'statusCancelled';
  barColor: string;
  textColor: string;
}> = [
  { status: 'pending_payment', labelKey: 'statusPendingPayment', barColor: 'bg-[#D97706]', textColor: 'text-[#B77911]' },
  { status: 'received', labelKey: 'statusReceived', barColor: 'bg-[#5A6275]', textColor: 'text-[#5A6275]' },
  { status: 'preparing', labelKey: 'statusPreparing', barColor: 'bg-[#E5A11E]', textColor: 'text-[#B77911]' },
  { status: 'ready', labelKey: 'statusReady', barColor: 'bg-[#1B6B4A]', textColor: 'text-[#1B6B4A]' },
  { status: 'collected', labelKey: 'statusCollected', barColor: 'bg-[#17378C]', textColor: 'text-[#17378C]' },
  { status: 'cancelled', labelKey: 'statusCancelled', barColor: 'bg-[#C03B2B]', textColor: 'text-[#C03B2B]' },
];

function formatShortDay(isoDate: string, locale: 'en' | 'hi'): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function AdminDashboardTab({
  report,
  selectedDate,
  isLoading,
  errorMessage,
  pickedDriveFile = null,
  isPickingDrive = false,
  onOpenDrivePicker,
  onClearPickedDriveFile,
  onDateChange,
  onResetToday,
  onExportCsv,
  openOrdersCount = 0,
  onOpenOrders,
}: AdminDashboardTabProps) {
  const { language, t } = useLanguage();
  const [exportingKind, setExportingKind] = useState<'orders' | 'waste' | null>(null);

  async function handleExport(kind: 'orders' | 'waste') {
    setExportingKind(kind);
    try {
      await onExportCsv(kind);
    } finally {
      setExportingKind(null);
    }
  }

  const maxDailyOrders = report
    ? Math.max(1, ...report.ordersPerDay.map((day) => day.count))
    : 1;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('adminTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('adminHelper')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-white border border-[#E4DDD0] rounded-full px-4 py-1.5 min-h-[42px]">
            <Calendar className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
            <label htmlFor="admin-report-date" className="text-xs font-medium text-[#5A6275] whitespace-nowrap">
              {t('adminDateFilterLabel')}
            </label>
            <input
              id="admin-report-date"
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) onDateChange(e.target.value);
              }}
              className="text-sm font-semibold text-[#1B243B] bg-transparent focus:outline-none tabular-nums"
            />
          </div>

          <button
            type="button"
            onClick={onResetToday}
            className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] transition-colors whitespace-nowrap cursor-pointer"
          >
            {t('adminTodayButton')}
          </button>

          <button
            type="button"
            disabled={exportingKind !== null}
            onClick={() => void handleExport('orders')}
            className="min-h-[42px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exportingKind === 'orders' ? t('adminExporting') : t('adminExportOrdersCsv')}</span>
          </button>

          <button
            type="button"
            disabled={exportingKind !== null}
            onClick={() => void handleExport('waste')}
            className="min-h-[42px] px-4 py-2 rounded-full border border-[#17378C]/30 bg-white hover:bg-[#E9EFFB] disabled:opacity-60 text-[#17378C] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exportingKind === 'waste' ? t('adminExporting') : t('adminExportWasteCsv')}</span>
          </button>

          {onOpenDrivePicker && (
            <button
              type="button"
              disabled={isPickingDrive}
              onClick={onOpenDrivePicker}
              className="min-h-[42px] px-4 py-2 rounded-full border border-[#17378C]/30 bg-white hover:bg-[#E9EFFB] disabled:opacity-60 text-[#17378C] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('driveBrowseButton')}</span>
            </button>
          )}
        </div>
      </div>

      {pickedDriveFile && (
        <div className="bg-[#E9EFFB] border border-[#CFD9F2] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderOpen className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#17378C]">
                {t('driveFileSelectedLabel')}: <span className="font-bold">{pickedDriveFile.name}</span>
              </p>
              <p className="text-[11px] text-[#5A6275] truncate">{pickedDriveFile.mimeType}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pickedDriveFile.url && (
              <a
                href={pickedDriveFile.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[34px] px-3 py-1 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <span>{t('driveOpenFileLink')}</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
            {onClearPickedDriveFile && (
              <button
                type="button"
                onClick={onClearPickedDriveFile}
                aria-label={t('driveClearPickedFile')}
                className="min-h-[34px] min-w-[34px] rounded-full border border-[#CFD9F2] bg-white hover:bg-[#FAF7F0] text-[#5A6275] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {isLoading && !report ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((slot) => (
            <div key={slot} className="h-40 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          ))}
        </div>
      ) : report ? (
        <div className="space-y-6">
          {/* Row 1: Summary Totals & Status Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-[#17378C] text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white/75">{t('cardOrdersToday')}</h2>
                <p className="text-4xl font-bold text-white tabular-nums mt-2">
                  {report.ordersToday}
                </p>
              </div>
              <div className="mt-5 pt-4 border-t border-white/15 flex items-center justify-between text-sm">
                <span className="text-white/75">{t('cardSalesToday')}</span>
                <span className="font-bold text-[#E5A11E] tabular-nums">₹{report.revenueToday}</span>
              </div>
            </div>

            <section className="lg:col-span-2 bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-sm font-bold text-[#17378C]">{t('cardOrdersByStatus')}</h2>
                {onOpenOrders && (
                  <button
                    type="button"
                    onClick={onOpenOrders}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {openOrdersCount > 0
                        ? `${t('adminOpenOrdersQueue')} (${openOrdersCount})`
                        : t('adminOpenOrdersQueue')}
                    </span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {STATUS_ROWS.map((item) => (
                  <div key={item.status} className="rounded-2xl p-3 bg-[#FAF7F0]">
                    <div className={`w-full h-1.5 rounded-full mb-2 ${item.barColor}`} />
                    <p className={`text-xs font-semibold ${item.textColor}`}>{t(item.labelKey)}</p>
                    <p className="text-2xl font-bold text-[#1B243B] tabular-nums mt-1">
                      {report.statusCounts[item.status] ?? 0}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Row 2: Most Ordered (Top 5) & Food Wasted and Why */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6">
              <h2 className="text-base font-bold text-[#17378C] mb-3">{t('cardMostOrdered')}</h2>
              {report.topItems.length === 0 ? (
                <p className="text-sm text-[#5A6275]">{t('adminNoTopItems')}</p>
              ) : (
                <ul className="divide-y divide-[#E4DDD0]">
                  {report.topItems.map((item, idx) => (
                    <li key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="text-xs font-bold text-[#5A6275] tabular-nums w-5">
                          {idx + 1}.
                        </span>
                        <span className="font-semibold text-[#1B243B] truncate">
                          {language === 'hi' ? item.name_hi : item.name_en}
                        </span>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <span className="font-bold text-[#17378C]">
                          {item.total_quantity} {t('adminUnitsSuffix')}
                        </span>
                        <span className="text-[#5A6275] ml-2">· ₹{item.total_sales}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6">
              <h2 className="text-base font-bold text-[#17378C] mb-3">{t('cardFoodWasted')}</h2>
              {report.wasteByReason.length === 0 ? (
                <p className="text-sm text-[#5A6275]">{t('adminNoWaste')}</p>
              ) : (
                <ul className="divide-y divide-[#E4DDD0]">
                  {report.wasteByReason.map((row) => (
                    <li key={row.reason} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <span className="font-semibold text-[#1B243B]">
                        {t(getWasteReasonLabelKey(row.reason))}
                      </span>
                      <span className="tabular-nums text-[#C03B2B] font-bold">
                        {row.total_quantity} {t('adminWasteUnitsSuffix')}
                        <span className="text-xs font-normal text-[#5A6275] ml-1.5">
                          ({row.entry_count} {t('adminEntriesSuffix')})
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Row 3: 7-day Bar Chart */}
          <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6">
            <h2 className="text-base font-bold text-[#17378C] mb-5">{t('cardOrdersPerDay')}</h2>
            <div className="grid grid-cols-7 gap-2 sm:gap-4 items-end h-44 pt-6 border-b border-[#E4DDD0]">
              {report.ordersPerDay.map((day) => {
                const heightPercent = Math.round((day.count / maxDailyOrders) * 100);
                const isSelectedDay = day.date === report.selectedDate;
                return (
                  <div key={day.date} className="h-full flex flex-col justify-end items-center gap-1.5 min-w-0">
                    <span className="text-xs font-bold text-[#1B243B] tabular-nums">{day.count}</span>
                    <div className="w-full max-w-[44px] flex-1 flex items-end">
                      <div
                        key={`${report.selectedDate}-${day.date}-${day.count}`}
                        className={`w-full rounded-t-xl mealo-bar-grow ${
                          day.count === 0
                            ? 'bg-[#E9EFFB] min-h-[4px]'
                            : isSelectedDay
                              ? 'bg-[#E5A11E]'
                              : 'bg-[#17378C]'
                        }`}
                        style={{ height: day.count === 0 ? '4px' : `${Math.max(12, heightPercent)}%` }}
                        aria-label={`${day.date}: ${day.count}`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-7 gap-2 sm:gap-4 pt-2">
              {report.ordersPerDay.map((day) => (
                <span
                  key={day.date}
                  className={`text-[11px] sm:text-xs text-center tabular-nums truncate ${
                    day.date === report.selectedDate ? 'font-bold text-[#17378C]' : 'text-[#5A6275]'
                  }`}
                >
                  {formatShortDay(day.date, language)}
                </span>
              ))}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
