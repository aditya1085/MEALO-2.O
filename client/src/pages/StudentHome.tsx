// Coordinates Student tabs (Menu, Cart, My Orders), live cart state, Campus ID & WhatsApp prompt, and real-time Firestore orders + notifications.

import { Bell, CheckCircle2, ClipboardList, IdCard, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AppShell, type NavItem } from '../components/AppShell';
import { StudentCartTab } from '../components/StudentCartTab';
import { StudentMenuTab } from '../components/StudentMenuTab';
import { StudentOrdersTab } from '../components/StudentOrdersTab';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  cancelOrder,
  listMenuItems,
  normalizeWhatsappNumber,
  placeOrderAtomic,
  subscribeStudentOrders,
  triggerOrderNotification,
} from '../lib/firestoreApi';
import type {
  CartLine,
  MenuItem,
  OrderNotificationDelivery,
  OrderRecord,
  OrderStatus,
} from '../lib/types';

const GUIDE_DISMISSED_KEY = 'mealo_how_it_works_dismissed';
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;

interface StudentHomeProps {
  onLogout: () => void;
}

interface LiveStatusAlert {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
}

export function StudentHome({ onLogout }: StudentHomeProps) {
  const { user, getIdToken, updateContactDetails } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'menu' | 'cart' | 'orders'>('menu');
  const [showGuide, setShowGuide] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(GUIDE_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [campusIdInput, setCampusIdInput] = useState('');
  const [whatsappInput, setWhatsappInput] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [isSavingContact, setIsSavingContact] = useState(false);

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});
  const [cartBumpTick, setCartBumpTick] = useState(0);
  const [animateCards, setAnimateCards] = useState(true);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);
  const [confirmedDelivery, setConfirmedDelivery] = useState<OrderNotificationDelivery | null>(null);

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [liveAlert, setLiveAlert] = useState<LiveStatusAlert | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'denied'
  );

  const prevStatusesRef = useRef<Map<string, OrderStatus>>(new Map());
  const hasLoadedOrdersRef = useRef(false);

  const loadMenu = useCallback(async () => {
    if (!user) return;
    try {
      const items = await listMenuItems(false);
      setMenuItems(items);
      setMenuError(null);
    } catch {
      setMenuError(t('errorGeneric'));
    } finally {
      setIsMenuLoading(false);
    }
  }, [user, t]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  // Live Firestore order listener for this student's orders + instant status transition notifications.
  useEffect(() => {
    if (!user) return;
    setIsOrdersLoading(true);
    const unsubscribe = subscribeStudentOrders(
      user.uid,
      (liveOrders) => {
        if (hasLoadedOrdersRef.current) {
          for (const order of liveOrders) {
            const previousStatus = prevStatusesRef.current.get(order.id);
            if (previousStatus && previousStatus !== order.status) {
              setLiveAlert({
                orderId: order.id,
                orderNumber: order.order_number,
                status: order.status,
              });

              if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
                const statusTitle =
                  order.status === 'ready'
                    ? t('notifOrderReadyTitle')
                    : order.status === 'collected'
                      ? t('notifOrderCollectedTitle')
                      : order.status === 'preparing'
                        ? t('notifOrderPreparingTitle')
                        : t('notifOrderCancelledTitle');
                try {
                  new window.Notification(`MEALO #${order.order_number}`, {
                    body: statusTitle,
                    tag: `mealo-order-${order.id}-${order.status}`,
                  });
                } catch {
                  // Ignore browser notification restrictions.
                }
              }
              break;
            }
          }
        }

        const nextMap = new Map<string, OrderStatus>();
        for (const order of liveOrders) {
          nextMap.set(order.id, order.status);
        }
        prevStatusesRef.current = nextMap;
        hasLoadedOrdersRef.current = true;

        setOrders(liveOrders);
        setOrdersError(null);
        setIsOrdersLoading(false);
      },
      () => {
        setOrdersError(t('errorGeneric'));
        setIsOrdersLoading(false);
      }
    );
    return unsubscribe;
  }, [user, ordersRefreshKey, t]);

  // Play staggered entrance only once on the initial menu load.
  useEffect(() => {
    if (isMenuLoading || menuItems.length === 0 || !animateCards) return;
    const timer = window.setTimeout(() => {
      setAnimateCards(false);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isMenuLoading, menuItems.length, animateCards]);

  function handleDismissGuide() {
    setShowGuide(false);
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in restricted iframes.
    }
  }

  async function handleEnableBrowserAlerts() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await window.Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // Ignore unsupported environments.
    }
  }

  async function handleSaveContactDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setContactError(null);

    const needsCampus = !user.campus_id;
    const needsWhatsapp = !user.whatsapp_number;

    const updates: { campusId?: string; whatsappNumber?: string } = {};

    if (needsCampus || campusIdInput.trim().length > 0) {
      const normalizedCampus = campusIdInput.trim().toUpperCase();
      if (!CAMPUS_ID_RE.test(normalizedCampus)) {
        setContactError(t('errorInvalidCampusId'));
        return;
      }
      updates.campusId = normalizedCampus;
    }

    if (needsWhatsapp || whatsappInput.trim().length > 0) {
      const normalizedWhatsapp = normalizeWhatsappNumber(whatsappInput);
      if (normalizedWhatsapp === null || normalizedWhatsapp === '') {
        setContactError(t('errorInvalidWhatsapp'));
        return;
      }
      updates.whatsappNumber = normalizedWhatsapp;
    }

    setIsSavingContact(true);
    try {
      await updateContactDetails(updates);
      setCampusIdInput('');
      setWhatsappInput('');
    } catch {
      setContactError(t('errorGeneric'));
    } finally {
      setIsSavingContact(false);
    }
  }

  function handleAddItem(item: MenuItem) {
    if (item.is_available === 0) return;
    setConfirmedOrder(null);
    setConfirmedDelivery(null);
    setCartError(null);
    setCartBumpTick((prev) => prev + 1);
    setCartQuantities((prev) => ({
      ...prev,
      [item.id]: (prev[item.id] ?? 0) + 1,
    }));
  }

  function handleChangeQuantity(itemId: string, delta: number) {
    setCartError(null);
    if (delta > 0) {
      setCartBumpTick((prev) => prev + 1);
    }
    setCartQuantities((prev) => {
      const next = (prev[itemId] ?? 0) + delta;
      if (next <= 0) {
        const updated = { ...prev };
        delete updated[itemId];
        return updated;
      }
      return { ...prev, [itemId]: Math.min(next, 50) };
    });
  }

  function handleRemoveItem(itemId: string) {
    setCartError(null);
    setCartQuantities((prev) => {
      const updated = { ...prev };
      delete updated[itemId];
      return updated;
    });
  }

  const cartLines = useMemo<CartLine[]>(() => {
    const itemById = new Map(menuItems.map((item) => [item.id, item]));
    const lines: CartLine[] = [];
    for (const [idStr, quantity] of Object.entries(cartQuantities)) {
      const item = itemById.get(idStr);
      if (item && quantity > 0) {
        lines.push({ item, quantity });
      }
    }
    return lines;
  }, [menuItems, cartQuantities]);

  const totalCartCount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.quantity, 0),
    [cartLines]
  );

  const totalCartAmount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.item.price * line.quantity, 0),
    [cartLines]
  );

  async function handlePlaceOrder() {
    if (!user || cartLines.length === 0) return;
    setIsPlacingOrder(true);
    setCartError(null);
    setConfirmedDelivery(null);

    try {
      const result = await placeOrderAtomic({
        userId: user.uid,
        customerName: user.name,
        campusId: user.campus_id,
        notifyEmail: user.email,
        notifyWhatsapp: user.whatsapp_number,
        orderType: 'online',
        items: cartLines.map((line) => ({
          itemId: line.item.id,
          quantity: line.quantity,
        })),
      });

      if (!result.ok) {
        const names = result.unavailableItems
          .map((item) => (language === 'hi' ? item.name_hi : item.name_en))
          .join(', ');
        setCartError(`${t('errorItemsUnavailable')} ${names}`);
        await loadMenu();
        return;
      }

      setConfirmedOrder(result.order);
      setCartQuantities({});

      void getIdToken().then(async (idToken) => {
        const delivery = await triggerOrderNotification({
          idToken,
          order: result.order,
          event: 'received',
          language,
          fallbackEmail: user.email,
          fallbackWhatsapp: user.whatsapp_number,
          fallbackCampusId: user.campus_id,
        });
        if (delivery) {
          setConfirmedDelivery(delivery);
        }
      });
    } catch {
      setCartError(t('errorGeneric'));
    } finally {
      setIsPlacingOrder(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!user) return;
    setCancellingOrderId(orderId);
    setOrdersError(null);
    const targetOrder = orders.find((o) => o.id === orderId);
    try {
      await cancelOrder(orderId);
      if (targetOrder) {
        void getIdToken().then((idToken) =>
          triggerOrderNotification({
            idToken,
            order: { ...targetOrder, status: 'cancelled' },
            event: 'cancelled',
            language,
            fallbackEmail: user.email,
            fallbackWhatsapp: user.whatsapp_number,
            fallbackCampusId: user.campus_id,
          })
        );
      }
    } catch {
      setOrdersError(t('errorCannotCancel'));
    } finally {
      setCancellingOrderId(null);
    }
  }

  const cartLabel = totalCartCount > 0 ? `${t('navCart')} (${totalCartCount})` : t('navCart');

  const navItems: NavItem[] = [
    { id: 'menu', label: t('navMenu'), icon: <UtensilsCrossed className="w-5 h-5" aria-hidden="true" /> },
    {
      id: 'cart',
      label: cartLabel,
      icon: <ShoppingBag className="w-5 h-5" aria-hidden="true" />,
      bumpKey: cartBumpTick,
    },
    { id: 'orders', label: t('navMyOrders'), icon: <ClipboardList className="w-5 h-5" aria-hidden="true" /> },
  ];

  const needsContactPrompt = Boolean(user && (!user.campus_id || !user.whatsapp_number));

  function renderLiveAlertMessage(alert: LiveStatusAlert): string {
    switch (alert.status) {
      case 'preparing':
        return t('notifOrderPreparingTitle');
      case 'ready':
        return t('notifOrderReadyTitle');
      case 'collected':
        return t('notifOrderCollectedTitle');
      case 'cancelled':
        return t('notifOrderCancelledTitle');
      default:
        return t('notifOrderReceivedTitle');
    }
  }

  return (
    <AppShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={(tab) => {
        if (tab !== 'cart') {
          setConfirmedOrder(null);
          setConfirmedDelivery(null);
        }
        setActiveTab(tab as 'menu' | 'cart' | 'orders');
      }}
      onLogout={onLogout}
      variant="mobile-first"
    >
      <div key={activeTab} className="mealo-page-fade space-y-5">
        {liveAlert && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              liveAlert.status === 'ready' || liveAlert.status === 'collected'
                ? 'bg-[#DCF0E6] border-[#1B6B4A]/40 text-[#1B6B4A]'
                : liveAlert.status === 'cancelled'
                  ? 'bg-[#FDECEC] border-[#C03B2B]/40 text-[#C03B2B]'
                  : 'bg-[#FFF9ED] border-[#E5A11E] text-[#1B243B]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {liveAlert.status === 'collected' || liveAlert.status === 'ready' ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Bell className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                <p className="text-sm font-bold tabular-nums">
                  {t('orderNumberLabel')} #{liveAlert.orderNumber} — {renderLiveAlertMessage(liveAlert)}
                </p>
                {liveAlert.status === 'collected' && (
                  <p className="text-xs opacity-90 mt-0.5">{t('orderCompletedNotice')}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
              {activeTab !== 'orders' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('orders');
                    setLiveAlert(null);
                  }}
                  className="min-h-[36px] px-3.5 py-1 rounded-full bg-white text-[#17378C] border border-[#E4DDD0] text-xs font-semibold cursor-pointer"
                >
                  {t('trackOrderButton')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveAlert(null)}
                aria-label={t('dismissGuide')}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full hover:bg-black/5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {needsContactPrompt && user && (
          <form
            onSubmit={(e) => void handleSaveContactDetails(e)}
            className="bg-white border border-[#E4DDD0] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <IdCard className="w-5 h-5 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-[#17378C]">{t('contactPromptTitle')}</p>
                <p className="text-xs text-[#5A6275]">{t('contactPromptHelper')}</p>
                {contactError && (
                  <p role="alert" className="text-xs text-[#C03B2B] font-medium mt-1">
                    {contactError}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!user.campus_id && (
                <input
                  type="text"
                  value={campusIdInput}
                  onChange={(e) => setCampusIdInput(e.target.value.toUpperCase())}
                  placeholder={t('campusIdPlaceholder')}
                  aria-label={t('campusIdLabel')}
                  className="min-h-[40px] w-36 px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] uppercase tabular-nums"
                />
              )}
              {!user.whatsapp_number && (
                <input
                  type="tel"
                  value={whatsappInput}
                  onChange={(e) => setWhatsappInput(e.target.value)}
                  placeholder={t('whatsappPlaceholder')}
                  aria-label={t('whatsappLabel')}
                  className="min-h-[40px] w-44 px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] tabular-nums"
                />
              )}
              <button
                type="submit"
                disabled={isSavingContact}
                className="min-h-[40px] px-4 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {isSavingContact ? t('savingCampusId') : t('saveContactButton')}
              </button>
            </div>
          </form>
        )}

        {notifPermission === 'default' && (
          <div className="flex items-center justify-between gap-3 bg-[#E9EFFB]/70 border border-[#CFD9F2] rounded-2xl px-4 py-2.5 text-xs">
            <span className="text-[#17378C] font-medium inline-flex items-center gap-2">
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('enableAlertsPrompt')}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleEnableBrowserAlerts()}
              className="min-h-[34px] px-3.5 py-1 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white font-semibold whitespace-nowrap cursor-pointer"
            >
              {t('enableAlertsButton')}
            </button>
          </div>
        )}

        {activeTab === 'menu' && (
          <StudentMenuTab
            items={menuItems}
            isLoading={isMenuLoading}
            error={menuError}
            cartQuantities={cartQuantities}
            showGuide={showGuide}
            animateCards={animateCards}
            cartBumpTick={cartBumpTick}
            onDismissGuide={handleDismissGuide}
            onAddItem={handleAddItem}
            onChangeQuantity={handleChangeQuantity}
            onGoToCart={() => {
              setConfirmedOrder(null);
              setConfirmedDelivery(null);
              setActiveTab('cart');
            }}
          />
        )}

        {activeTab === 'cart' && (
          <StudentCartTab
            cartLines={cartLines}
            totalAmount={totalCartAmount}
            isPlacing={isPlacingOrder}
            errorMessage={cartError}
            confirmedOrder={confirmedOrder}
            confirmedDelivery={confirmedDelivery}
            onChangeQuantity={handleChangeQuantity}
            onRemoveItem={handleRemoveItem}
            onPlaceOrder={() => void handlePlaceOrder()}
            onGoToMenu={() => {
              setConfirmedOrder(null);
              setConfirmedDelivery(null);
              setActiveTab('menu');
            }}
            onTrackOrder={() => {
              setConfirmedOrder(null);
              setConfirmedDelivery(null);
              setActiveTab('orders');
            }}
          />
        )}

        {activeTab === 'orders' && (
          <StudentOrdersTab
            orders={orders}
            isLoading={isOrdersLoading}
            errorMessage={ordersError}
            cancellingId={cancellingOrderId}
            onRefresh={() => setOrdersRefreshKey((k) => k + 1)}
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
            onGoToMenu={() => setActiveTab('menu')}
          />
        )}
      </div>
    </AppShell>
  );
}

