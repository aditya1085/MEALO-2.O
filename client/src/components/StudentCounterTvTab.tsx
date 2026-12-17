// Student Counter LED TV Display Board: live token status table (Order Accepted, Preparing, Prepared · Ready) with real-time clock ETA & fullscreen mode.

import {
  CheckCircle2,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  computeLiveRemainingFromIso,
  formatClockTime,
} from '../lib/menuDefaults';
import { fetchCounterBoard } from '../lib/orderEngineClient';
import type { CounterBoardOrder, CounterBoardSnapshot } from '../lib/types';

interface StudentCounterTvTabProps {
  getIdToken: () => Promise<string | null>;
  onGoToMenu?: () => void;
}

type TvFilter = 'all' | 'ready' | 'preparing' | 'received';

function formatCountdownMs(diffMs: number): string {
  const totalSec = Math.max(0, Math.floor(diffMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function StudentCounterTvTab({
  getIdToken,
  onGoToMenu,
}: StudentCounterTvTabProps) {
  const { language, t } = useLanguage();
  const boardRef = useRef<HTMLDivElement | null>(null);

  const [snapshot, setSnapshot] = useState<CounterBoardSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filter, setFilter] = useState<TvFilter>('all');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadBoard = useCallback(
    async (manual = false) => {
      if (manual) setIsRefreshing(true);
      try {
        const token = await getIdToken();
        if (!token) return;
        const data = await fetchCounterBoard(token, language);
        if (data) {
          setSnapshot(data);
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [getIdToken, language]
  );

  // Initial load + 5s live counter polling
  useEffect(() => {
    void loadBoard(false);
    const poll = window.setInterval(() => {
      void loadBoard(false);
    }, 5000);
    return () => window.clearInterval(poll);
  }, [loadBoard]);

  // Real-time 1-second local clock & ETA countdown ticker
  useEffect(() => {
    const ticker = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(ticker);
  }, []);

  useEffect(() => {
    function handleFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (boardRef.current?.requestFullscreen) {
        await boardRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen restrictions inside embedded iframes.
    }
  }

  const orders = useMemo(() => snapshot?.orders ?? [], [snapshot]);

  const readyTokens = useMemo(
    () => orders.filter((o) => o.status === 'ready'),
    [orders]
  );
  const preparingTokens = useMemo(
    () => orders.filter((o) => o.status === 'preparing'),
    [orders]
  );
  const acceptedTokens = useMemo(
    () => orders.filter((o) => o.status === 'received'),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    if (filter === 'all') return orders;
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  const clockDisplay = useMemo(
    () =>
      new Date(nowMs).toLocaleTimeString(language === 'hi' ? 'hi-IN' : 'en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }),
    [nowMs, language]
  );

  function renderStatusCell(order: CounterBoardOrder) {
    if (order.status === 'ready') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4ADE80]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('tvStatusReady')}</span>
        </span>
      );
    }
    if (order.status === 'preparing') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FBBF24]">
          <Flame className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('tvStatusPreparing')}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#60A5FA]">
        <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{t('tvStatusAccepted')}</span>
      </span>
    );
  }

  function renderReadyTimeCell(order: CounterBoardOrder) {
    if (order.status === 'ready') {
      return (
        <span className="font-mono text-xs sm:text-sm font-bold text-[#4ADE80]">
          {t('tvReadyNowText')}
        </span>
      );
    }

    const { remainingSecondsTotal, readyAtMs } = computeLiveRemainingFromIso(
      order.estimatedReadyAt,
      order.etaMinutes,
      nowMs
    );
    const diffMs = remainingSecondsTotal * 1000;
    const readyClock = formatClockTime(readyAtMs, language);

    return (
      <div className="font-mono tabular-nums leading-tight">
        <div className="text-xs sm:text-sm font-bold text-[#F8FAFC]">
          {t('etaReadyByPrefix')} {readyClock}
        </div>
        <div className="text-[11px] text-[#94A3B8] mt-0.5">
          {diffMs > 0
            ? `${formatCountdownMs(diffMs)} ${t('etaMinLeftSuffix')}`
            : t('etaFinishingSoon')}
        </div>
      </div>
    );
  }

  function renderColumnTokens(
    list: CounterBoardOrder[],
    emptyLabel: string,
    accentColorClass: string,
    cardBgClass: string
  ) {
    if (list.length === 0) {
      return <p className="text-xs text-[#64748B] py-3">{emptyLabel}</p>;
    }
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
        {list.slice(0, 12).map((o) => (
          <div
            key={o.orderNumber}
            className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
              o.isMine
                ? 'border-[#FBBF24] bg-[#1E293B]'
                : `border-[#22304D] ${cardBgClass}`
            }`}
          >
            <span className={`font-mono text-base sm:text-lg font-bold tabular-nums ${accentColorClass}`}>
              #{o.orderNumber}
            </span>
            {o.isMine && (
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#FBBF24]">
                {t('tvMyOrderTag')}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={boardRef}
      className={`rounded-3xl bg-[#0B1220] border border-[#22304D] text-[#F8FAFC] p-4 sm:p-6 space-y-5 shadow-[0_12px_36px_rgba(11,18,32,0.28)] ${
        isFullscreen ? 'min-h-screen rounded-none overflow-y-auto' : ''
      }`}
    >
      {/* Top LED Bezel Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#22304D] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Monitor className="w-5 h-5 text-[#60A5FA] shrink-0" aria-hidden="true" />
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              {t('tvTitle')}
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-[#94A3B8]">{t('tvSubtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl bg-[#111A2E] border border-[#22304D] px-3.5 py-2 font-mono tabular-nums text-right">
            <div className="text-sm sm:text-base font-bold text-[#F8FAFC] leading-none">
              {clockDisplay}
            </div>
            <div className="text-[11px] text-[#94A3B8] mt-1">
              {t('tvLiveQueueSummary')}: {orders.length}
              {snapshot?.queueLoad && snapshot.queueLoad.estimatedQueueWaitMinutes > 0
                ? ` (+${snapshot.queueLoad.estimatedQueueWaitMinutes}m)`
                : ''}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadBoard(true)}
            disabled={isRefreshing}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-[#22304D] bg-[#111A2E] hover:bg-[#1A2642] text-xs font-semibold text-[#E2E8F0] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{t('refreshOrdersButton')}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-[#334155] bg-[#17378C] hover:bg-[#1D44B8] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isFullscreen ? t('tvExitFullscreenBtn') : t('tvFullscreenBtn')}</span>
          </button>
        </div>
      </header>

      {/* 3-Column Counter Token Summary Panels */}
      <section aria-label={t('tvTitle')} className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-[#111A2E] border border-[#22304D] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#22304D] pb-2.5">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#60A5FA]">
              <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('tvStatusAccepted')}</span>
            </span>
            <span className="font-mono text-sm font-bold text-[#94A3B8] tabular-nums">
              {acceptedTokens.length}
            </span>
          </div>
          {renderColumnTokens(
            acceptedTokens,
            t('staffEmptyNew'),
            'text-[#60A5FA]',
            'bg-[#0E1729]'
          )}
        </div>

        <div className="rounded-2xl bg-[#111A2E] border border-[#22304D] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#22304D] pb-2.5">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#FBBF24]">
              <Flame className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('tvStatusPreparing')}</span>
            </span>
            <span className="font-mono text-sm font-bold text-[#94A3B8] tabular-nums">
              {preparingTokens.length}
            </span>
          </div>
          {renderColumnTokens(
            preparingTokens,
            t('staffEmptyPreparing'),
            'text-[#FBBF24]',
            'bg-[#0E1729]'
          )}
        </div>

        <div className="rounded-2xl bg-[#111A2E] border border-[#22304D] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#22304D] pb-2.5">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('tvStatusReady')}</span>
            </span>
            <span className="font-mono text-sm font-bold text-[#94A3B8] tabular-nums">
              {readyTokens.length}
            </span>
          </div>
          {renderColumnTokens(
            readyTokens,
            t('staffEmptyReady'),
            'text-[#4ADE80]',
            'bg-[#0F241C]'
          )}
        </div>
      </section>

      {/* Segmented Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t('tvColStatus')}
          className="inline-flex flex-wrap gap-1.5 rounded-xl bg-[#111A2E] border border-[#22304D] p-1"
        >
          {(
            [
              { id: 'all', label: `${t('tvFilterAll')} (${orders.length})` },
              { id: 'ready', label: `${t('tvStatusReady')} (${readyTokens.length})` },
              { id: 'preparing', label: `${t('tvStatusPreparing')} (${preparingTokens.length})` },
              { id: 'received', label: `${t('tvStatusAccepted')} (${acceptedTokens.length})` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#17378C] text-white'
                    : 'text-[#94A3B8] hover:text-white hover:bg-[#1A2642]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {snapshot?.serverTimeIso && (
          <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
            {t('tvLastSyncedLabel')}: {formatClockTime(Date.parse(snapshot.serverTimeIso), language)}
          </span>
        )}
      </div>

      {/* Live Counter LED Token Table */}
      <div className="rounded-2xl bg-[#111A2E] border border-[#22304D] overflow-hidden">
        {isLoading && orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#94A3B8]">{t('loading')}</div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[#94A3B8]">{t('tvEmptyBoard')}</p>
            {onGoToMenu && (
              <button
                type="button"
                onClick={onGoToMenu}
                className="min-h-[42px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#1D44B8] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
                <span>{t('goToMenuButton')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#22304D] bg-[#0E1729] text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  <th className="py-3 px-4">{t('tvColToken')}</th>
                  <th className="py-3 px-4">{t('tvColItems')}</th>
                  <th className="py-3 px-4">{t('tvColStatus')}</th>
                  <th className="py-3 px-4 text-right">{t('tvColReadyTime')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22304D] text-sm">
                {filteredOrders.map((order) => (
                  <tr
                    key={order.orderNumber}
                    className={
                      order.isMine
                        ? 'bg-[#172544]'
                        : order.status === 'ready'
                          ? 'bg-[#0F241C]/50'
                          : 'hover:bg-[#16213A]'
                    }
                  >
                    <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-base sm:text-lg font-bold tabular-nums ${
                            order.status === 'ready'
                              ? 'text-[#4ADE80]'
                              : order.status === 'preparing'
                                ? 'text-[#FBBF24]'
                                : 'text-[#60A5FA]'
                          }`}
                        >
                          #{order.orderNumber}
                        </span>
                        {order.isMine && (
                          <span className="px-1.5 py-0.5 rounded bg-[#FBBF24]/15 border border-[#FBBF24]/40 text-[10px] font-bold text-[#FBBF24] uppercase">
                            {t('tvMyOrderTag')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-middle text-[#E2E8F0] min-w-[200px]">
                      <div className="font-medium leading-snug">{order.itemsSummary}</div>
                      <div className="text-[11px] text-[#94A3B8] mt-0.5">
                        {order.orderType === 'walk_in' ? t('orderTypeWalkIn') : t('orderTypeOnline')}
                        {order.fifoPosition > 0 ? ` · #${order.fifoPosition}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                      {renderStatusCell(order)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap align-middle text-right">
                      {renderReadyTimeCell(order)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
