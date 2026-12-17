// Dedicated Waste Collector Dashboard (/waste_collector): Available Waste Requests (self-accept), My Accepted Requests (On the Way / Collected + proof), and Completed Collections.

import {
  AlertCircle,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  Image as ImageIcon,
  Inbox,
  Leaf,
  MapPin,
  Phone,
  Recycle,
  RefreshCw,
  Truck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AccountProfileSection } from '../components/AccountProfileSection';
import { AppShell, type NavItem } from '../components/AppShell';
import { WasteZoneSelect } from '../components/WasteZoneSelect';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type {
  CanteenLocation,
  WasteCategory,
  WasteCollectorProfile,
  WasteManagementRecord,
  WasteNotificationItem,
  WasteRequestStatus,
} from '../lib/types';
import {
  acceptAvailableWasteRequest,
  DEFAULT_CANTEEN_OPTIONS,
  fetchCollectorDashboard,
  fetchWasteNotifications,
  markAllWasteNotificationsAsRead,
  registerCollectorSelfProfile,
  updateCollectorWasteRequestStatus,
} from '../lib/wasteClient';

interface CollectorHomeProps {
  onLogout: () => void;
}

type CollectorTab = 'available' | 'accepted' | 'completed';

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

export function CollectorHome({ onLogout }: CollectorHomeProps) {
  const { user, getIdToken } = useAuth();
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState<CollectorTab>('available');
  const [showAccount, setShowAccount] = useState(false);
  const [collector, setCollector] = useState<WasteCollectorProfile | null>(null);
  const [canteens, setCanteens] = useState<CanteenLocation[]>(DEFAULT_CANTEEN_OPTIONS);
  const [availableRequests, setAvailableRequests] = useState<WasteManagementRecord[]>([]);
  const [acceptedRequests, setAcceptedRequests] = useState<WasteManagementRecord[]>([]);
  const [completedRequests, setCompletedRequests] = useState<WasteManagementRecord[]>([]);
  const [notifications, setNotifications] = useState<WasteNotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [gardenLocationByTaskId, setGardenLocationByTaskId] = useState<Record<string, string>>({});

  // Lightbox preview for Admin-uploaded location/waste photo
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  // Collector self-profile phone & zone editing
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profilePhoneDraft, setProfilePhoneDraft] = useState('');
  const [profileZoneDraft, setProfileZoneDraft] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) {
        setIsLoading(true);
        setErrorMessage(null);
      }
      try {
        const token = await getIdToken();
        if (!token) throw new Error('missing_token');
        const [dashData, notifData] = await Promise.all([
          fetchCollectorDashboard(token),
          fetchWasteNotifications(token),
        ]);
        let activeCollector = dashData.collector;
        if (!activeCollector) {
          const synced = await registerCollectorSelfProfile(token, {
            name: user.name,
            mode: 'sync',
          }).catch(() => null);
          if (synced?.collector) {
            activeCollector = synced.collector;
          }
        }
        setCollector(activeCollector);
        if (dashData.canteens && dashData.canteens.length > 0) {
          setCanteens(dashData.canteens);
        }
        if (!silent) {
          setProfilePhoneDraft(activeCollector?.phone || user.whatsapp_number || '');
          setProfileZoneDraft(activeCollector?.zone || '');
        }
        setAvailableRequests(dashData.availableRequests);
        setAcceptedRequests(dashData.acceptedRequests);
        setCompletedRequests(dashData.completedRequests);
        setNotifications(notifData.notifications);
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

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Silent 10-second live refresh so newly published requests appear and requests claimed by others disappear automatically
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !isEditingProfile &&
        !busyTaskId
      ) {
        void loadData(true);
      }
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [loadData, isEditingProfile, busyTaskId]);

  async function handleSaveCollectorProfile(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setIsSavingProfile(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const res = await registerCollectorSelfProfile(token, {
        name: user.name,
        phone: profilePhoneDraft.trim(),
        zone: profileZoneDraft.trim(),
        mode: 'edit',
      });
      setCollector(res.collector);
      setIsEditingProfile(false);
      setNoticeMessage(t('collectorProfileSavedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 3000);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setIsSavingProfile(false);
    }
  }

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

  async function handleAcceptAvailableRequest(requestId: string) {
    setBusyTaskId(requestId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { request } = await acceptAvailableWasteRequest(token, requestId);
      setAvailableRequests((prev) => prev.filter((item) => item.id !== request.id));
      setAcceptedRequests((prev) => [request, ...prev.filter((item) => item.id !== request.id)]);
      setActiveTab('accepted');
      setNoticeMessage(t('collectorRequestAcceptedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 4000);
      void loadData(true);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'request_already_accepted' || code === 'request_not_available') {
        setErrorMessage(t('collectorAlreadyAcceptedError'));
      } else if (code === 'collector_inactive') {
        setErrorMessage(t('collectorInactiveError'));
      } else {
        setErrorMessage(t('errorGeneric'));
      }
      void loadData(true);
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkOnTheWay(requestId: string) {
    setBusyTaskId(requestId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { request } = await updateCollectorWasteRequestStatus(token, requestId, {
        status: 'on_the_way',
      });
      setAcceptedRequests((prev) =>
        prev.map((entry) => (entry.id === request.id ? request : entry))
      );
      setNoticeMessage(t('collectorStatusUpdatedNotice'));
      window.setTimeout(() => setNoticeMessage(null), 3000);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkPickedUp(taskId: string) {
    setBusyTaskId(taskId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { request } = await updateCollectorWasteRequestStatus(token, taskId, {
        status: 'collected',
      });
      setAcceptedRequests((prev) =>
        prev.map((entry) => (entry.id === request.id ? request : entry))
      );
      setNoticeMessage(t('collectorPickedUpNotice'));
      window.setTimeout(() => setNoticeMessage(null), 4000);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkComposting(taskId: string) {
    setBusyTaskId(taskId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { request } = await updateCollectorWasteRequestStatus(token, taskId, {
        status: 'composting',
      });
      setAcceptedRequests((prev) =>
        prev.map((entry) => (entry.id === request.id ? request : entry))
      );
      setNoticeMessage(t('collectorCompostingNotice'));
      window.setTimeout(() => setNoticeMessage(null), 4000);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleDeliverToGarden(taskId: string) {
    setBusyTaskId(taskId);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const gardenLocation =
        (gardenLocationByTaskId[taskId] || '').trim() || 'Campus Organic Garden';
      const { request } = await updateCollectorWasteRequestStatus(token, taskId, {
        status: 'delivered_to_garden',
        gardenLocation,
      });
      setAcceptedRequests((prev) => prev.filter((entry) => entry.id !== request.id));
      setCompletedRequests((prev) => [request, ...prev.filter((entry) => entry.id !== request.id)]);
      setNoticeMessage(t('collectorGardenDeliveredNotice'));
      window.setTimeout(() => setNoticeMessage(null), 4500);
    } catch {
      setErrorMessage(t('errorGeneric'));
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkAllRead() {
    const token = await getIdToken();
    if (!token) return;
    await markAllWasteNotificationsAsRead(token).catch(() => {});
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  }

  const unreadNotifications = notifications.filter((n) => n.is_read === 0);
  const isCollectorInactive = collector !== null && collector.is_active !== 1;

  const navItems: NavItem[] = [
    {
      id: 'available',
      label:
        availableRequests.length > 0
          ? `${t('navCollectorAvailable')} (${availableRequests.length})`
          : t('navCollectorAvailable'),
      icon: <Inbox className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'accepted',
      label:
        acceptedRequests.length > 0
          ? `${t('navCollectorAccepted')} (${acceptedRequests.length})`
          : t('navCollectorAccepted'),
      icon: <Truck className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'completed',
      label: `${t('navCollectorCompleted')} (${completedRequests.length})`,
      icon: <ClipboardCheck className="w-5 h-5" aria-hidden="true" />,
    },
  ];

  const displayedList =
    activeTab === 'available'
      ? availableRequests
      : activeTab === 'accepted'
        ? acceptedRequests
        : completedRequests;

  const emptyMessage =
    activeTab === 'available'
      ? t('collectorAvailableEmpty')
      : activeTab === 'accepted'
        ? t('collectorAcceptedEmpty')
        : t('collectorCompletedEmpty');

  return (
    <AppShell
      navItems={navItems}
      activeTab={showAccount ? '' : activeTab}
      onTabChange={(tab) => {
        setShowAccount(false);
        setActiveTab(tab as CollectorTab);
      }}
      onOpenAccount={() => setShowAccount((prev) => !prev)}
      accountActive={showAccount}
      onLogout={onLogout}
      variant="mobile-first"
    >
      {showAccount ? (
        <AccountProfileSection
          collectorProfile={collector}
          canteens={canteens}
          onCollectorProfileUpdated={(updated) => {
            setCollector(updated);
            setProfilePhoneDraft(updated.phone || '');
            setProfileZoneDraft(updated.zone || '');
          }}
          onBack={() => setShowAccount(false)}
        />
      ) : (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#17378C]">{t('collectorPortalTitle')}</h1>
            <p className="text-sm text-[#5A6275] mt-1">{t('collectorPortalHelper')}</p>
            {collector && (
              <p className="text-xs font-semibold text-[#1B6B4A] mt-1.5">
                {collector.name}
                {collector.zone ? ` · ${collector.zone}` : ''}
                {collector.phone ? ` · ${collector.phone}` : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsEditingProfile((prev) => !prev)}
              className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#1B243B] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>{t('collectorEditProfileBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadData(false)}
              className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('adminWasteRefresh')}</span>
            </button>
          </div>
        </div>

        {/* Quick Tab Switcher Bar (also mirrors AppShell navigation for fast desktop & mobile switching) */}
        <div className="inline-flex flex-wrap rounded-2xl border border-[#E4DDD0] bg-white p-1 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('available')}
            className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'available'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            {t('navCollectorAvailable')} ({availableRequests.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('accepted')}
            className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'accepted'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            {t('navCollectorAccepted')} ({acceptedRequests.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'completed'
                ? 'bg-[#17378C] text-white'
                : 'text-[#5A6275] hover:text-[#17378C]'
            }`}
          >
            {t('navCollectorCompleted')} ({completedRequests.length})
          </button>
        </div>

        {isCollectorInactive && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t('collectorInactiveBanner')}</span>
          </div>
        )}

        {collector && !collector.phone && !isEditingProfile && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-[#E5A11E]/50 bg-[#FFF9ED] text-sm text-[#9A630A]">
            <div className="flex items-start gap-2.5">
              <Phone className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{t('collectorAddPhonePrompt')}</span>
            </div>
            <button
              type="button"
              onClick={() => setIsEditingProfile(true)}
              className="min-h-[36px] px-4 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold cursor-pointer"
            >
              {t('collectorAddPhoneBtn')}
            </button>
          </div>
        )}

        {isEditingProfile && (
          <form
            onSubmit={(e) => void handleSaveCollectorProfile(e)}
            className="bg-white border border-[#E4DDD0] rounded-3xl p-4 sm:p-5 space-y-3 shadow-[0_2px_10px_rgba(23,55,140,0.04)]"
          >
            <p className="text-sm font-bold text-[#1B243B]">{t('collectorProfileFormTitle')}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="collector-profile-phone"
                  className="block text-xs font-semibold text-[#5A6275]"
                >
                  {t('wasteCollectorPhoneLabel')}
                </label>
                <input
                  id="collector-profile-phone"
                  type="tel"
                  maxLength={24}
                  value={profilePhoneDraft}
                  onChange={(e) => setProfilePhoneDraft(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:border-[#1B6B4A]"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="collector-profile-zone"
                  className="block text-xs font-semibold text-[#5A6275]"
                >
                  {t('wasteCollectorZoneLabel')}
                </label>
                <WasteZoneSelect
                  id="collector-profile-zone"
                  value={profileZoneDraft}
                  onChange={setProfileZoneDraft}
                  canteens={canteens}
                  accent="green"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="min-h-[42px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {isSavingProfile ? t('wasteSaving') : t('adminSaveChanges')}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingProfile(false)}
                className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white text-xs font-semibold text-[#5A6275] cursor-pointer"
              >
                {t('cancel')}
              </button>
            </div>
          </form>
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

        {noticeMessage && (
          <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6] text-sm font-semibold text-[#1B6B4A]">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{noticeMessage}</span>
          </div>
        )}

        {/* Unread New-Request Notifications */}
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

        {isLoading ? (
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
            {t('loading')}
          </div>
        ) : displayedList.length === 0 ? (
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-8 text-center text-sm text-[#5A6275]">
            {emptyMessage}
          </div>
        ) : (
          <div className="space-y-4">
            {displayedList.map((task) => {
              const isBusy = busyTaskId === task.id;
              const unitLabel = task.unit === 'liters' ? t('wasteUnitLiters') : t('wasteUnitKg');
              return (
                <article
                  key={task.id}
                  className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4 shadow-[0_2px_10px_rgba(23,55,140,0.04)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-[#17378C] tabular-nums">
                          {task.request_code}
                        </span>
                        {task.accepted_at && task.status !== 'available' && (
                          <span className="text-xs font-semibold text-[#1B6B4A]">
                            · {t('adminAcceptedAtLabel')}: {formatDateTime(task.accepted_at)}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-[#1B243B] mt-1 inline-flex items-center gap-1.5">
                        <Building2 className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
                        <span>{task.canteen_name}</span>
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeStyle(
                        task.status
                      )}`}
                    >
                      {getStatusLabel(task.status)}
                    </span>
                  </div>

                  {/* Core Request Metadata */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-3.5 text-xs">
                    <div>
                      <p className="text-[#5A6275] font-medium">{t('wasteTypeLabel')}</p>
                      <p className="font-bold text-[#1B243B] mt-0.5 tabular-nums">
                        {getWasteTypeLabel(task.waste_type)} · {task.quantity} {unitLabel}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#5A6275] font-medium">{t('wasteLocationLabel')}</p>
                      <p className="font-bold text-[#1B243B] mt-0.5 inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-[#17378C] shrink-0" aria-hidden="true" />
                        <span>{task.pickup_location}</span>
                      </p>
                    </div>
                    <div>
                      <p className="text-[#5A6275] font-medium">{t('collectorScheduleLabel')}</p>
                      <p className="font-bold text-[#17378C] mt-0.5 inline-flex items-center gap-1 tabular-nums">
                        <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {task.pickup_date || task.record_date}
                          {task.scheduled_time ? ` · ${task.scheduled_time}` : ''}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Waste Description & Collection Instructions */}
                  {task.description && (
                    <p className="text-xs text-[#5A6275]">
                      <strong className="text-[#1B243B]">{t('wasteDescriptionLabel')}:</strong>{' '}
                      {task.description}
                    </p>
                  )}

                  {task.collection_instructions && (
                    <div className="flex items-start gap-2 bg-[#E9EFFB]/60 border border-[#17378C]/15 rounded-2xl px-3.5 py-2.5 text-xs text-[#1B243B]">
                      <FileText className="w-4 h-4 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
                      <div>
                        <p className="font-bold text-[#17378C]">{t('wasteInstructionsLabel')}</p>
                        <p className="mt-0.5">{task.collection_instructions}</p>
                      </div>
                    </div>
                  )}

                  {/* Waste Image & Completion Proof Image Thumbnails */}
                  {(task.staff_photo_path || task.completion_photo_path) && (
                    <div className="flex flex-wrap items-center gap-4">
                      {task.staff_photo_path && (
                        <button
                          type="button"
                          onClick={() => setPreviewPhoto(task.staff_photo_path)}
                          className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] cursor-pointer"
                        >
                          <img
                            src={task.staff_photo_path}
                            alt={t('wasteImageLabel')}
                            className="w-10 h-10 rounded-xl object-cover border border-[#E4DDD0]"
                          />
                          <span className="inline-flex items-center gap-1">
                            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('wasteImageLabel')}</span>
                          </span>
                        </button>
                      )}
                      {task.completion_photo_path && (
                        <button
                          type="button"
                          onClick={() => setPreviewPhoto(task.completion_photo_path)}
                          className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-2xl border border-[#1B6B4A]/25 bg-[#DCF0E6]/40 hover:bg-[#DCF0E6] text-xs font-semibold text-[#1B6B4A] cursor-pointer"
                        >
                          <img
                            src={task.completion_photo_path}
                            alt={t('collectorProofPhotoLabel')}
                            className="w-10 h-10 rounded-xl object-cover border border-[#1B6B4A]/20"
                          />
                          <span className="inline-flex items-center gap-1">
                            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('collectorProofPhotoLabel')}</span>
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* ACTION AREA BY STATUS (Simplified: 1-tap lifecycle including Composting & Campus Garden Delivery) */}
                  {task.status === 'available' ? (
                    <div className="pt-1 space-y-2">
                      <button
                        type="button"
                        disabled={isBusy || isCollectorInactive}
                        onClick={() => void handleAcceptAvailableRequest(task.id)}
                        className="min-h-[44px] px-6 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {isBusy ? t('collectorAcceptingBtn') : t('collectorAcceptRequestBtn')}
                        </span>
                      </button>
                      <p className="text-[11px] text-[#5A6275]">{t('collectorEntryHandledByStaffNote')}</p>
                    </div>
                  ) : task.status === 'delivered_to_garden' || task.status === 'completed' ? (
                    <div className="bg-[#DCF0E6]/60 border border-[#1B6B4A]/20 rounded-2xl p-3.5 text-xs space-y-1.5">
                      {task.collected_quantity !== null && (
                        <p className="font-bold text-[#1B6B4A] tabular-nums">
                          {t('collectorCollectedQtyLabel')}: {task.collected_quantity} {unitLabel}
                        </p>
                      )}
                      {task.collected_at && (
                        <p className="text-[#5A6275] inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                          <span>
                            {t('adminCollectedAtLabel')}: {formatDateTime(task.collected_at)}
                          </span>
                        </p>
                      )}
                      {task.composted_at && (
                        <p className="text-[#14583B] font-semibold inline-flex items-center gap-1 tabular-nums ml-3">
                          <Recycle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {t('collectorCompostedAtLabel')}: {formatDateTime(task.composted_at)}
                          </span>
                        </p>
                      )}
                      {task.garden_delivered_at && (
                        <p className="text-[#0F5132] font-bold inline-flex items-center gap-1 tabular-nums">
                          <Leaf className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {t('collectorGardenDeliveredAtLabel')}:{' '}
                            {task.garden_location || 'Campus Organic Garden'} ·{' '}
                            {formatDateTime(task.garden_delivered_at)}
                          </span>
                        </p>
                      )}
                      {task.collector_remarks && (
                        <p className="text-[#1B243B]">
                          <strong>{t('collectorRemarksLabel')}:</strong> {task.collector_remarks}
                        </p>
                      )}
                      {task.verified_by && (
                        <p className="text-[#1B6B4A] font-semibold pt-0.5">
                          {t('collectorCompletedByAdmin')}: {task.verified_by}
                          {task.verified_at ? ` · ${formatDateTime(task.verified_at)}` : ''}
                        </p>
                      )}
                    </div>
                  ) : task.status === 'collected' ? (
                    <div className="space-y-3 pt-1">
                      <div className="bg-[#DCF0E6]/60 border border-[#1B6B4A]/20 rounded-2xl p-3 text-xs space-y-1">
                        {task.collected_at && (
                          <p className="text-[#1B6B4A] font-semibold inline-flex items-center gap-1 tabular-nums">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {t('adminCollectedAtLabel')}: {formatDateTime(task.collected_at)}
                            </span>
                          </p>
                        )}
                        <p className="text-[#9A630A] font-semibold">{t('collectorAwaitingStaffEntry')}</p>
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkComposting(task.id)}
                          className="min-h-[44px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Recycle className="w-4 h-4" aria-hidden="true" />
                          <span>{t('collectorProcessCompostBtn')}</span>
                        </button>
                      </div>
                    </div>
                  ) : task.status === 'composting' ? (
                    <div className="space-y-3 pt-1">
                      <div className="bg-[#E7F5EC] border border-[#1B6B4A]/30 rounded-2xl p-3 text-xs text-[#14583B] space-y-1">
                        <p className="font-bold inline-flex items-center gap-1.5">
                          <Recycle className="w-4 h-4" aria-hidden="true" />
                          <span>{t('wasteStatusComposting')}</span>
                        </p>
                        {task.composted_at && (
                          <p className="tabular-nums text-[11px]">
                            {t('collectorCompostedAtLabel')}: {formatDateTime(task.composted_at)}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          maxLength={140}
                          value={gardenLocationByTaskId[task.id] ?? ''}
                          onChange={(e) =>
                            setGardenLocationByTaskId((prev) => ({
                              ...prev,
                              [task.id]: e.target.value,
                            }))
                          }
                          placeholder={t('collectorGardenLocationPlaceholder')}
                          className="flex-1 min-h-[42px] px-3 py-1.5 text-xs bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B]"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeliverToGarden(task.id)}
                          className="min-h-[42px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <Leaf className="w-4 h-4" aria-hidden="true" />
                          <span>{t('collectorDeliverGardenBtn')}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Accepted or On the Way */
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap gap-2.5">
                        {task.status === 'accepted' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleMarkOnTheWay(task.id)}
                            className="min-h-[44px] px-5 py-2 rounded-full border border-[#17378C] bg-[#E9EFFB] hover:bg-[#17378C] hover:text-white disabled:opacity-60 text-[#17378C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Truck className="w-4 h-4" aria-hidden="true" />
                            <span>{t('collectorMarkOnWayBtn')}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkPickedUp(task.id)}
                          className="min-h-[44px] px-5 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                          <span>{t('collectorMarkPickedUpBtn')}</span>
                        </button>
                      </div>
                      <p className="text-[11px] text-[#5A6275]">{t('collectorEntryHandledByStaffNote')}</p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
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
              alt="Waste proof"
              className="w-full max-h-[75vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}
    </AppShell>
  );
}
