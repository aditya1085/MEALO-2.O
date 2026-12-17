// Coordinates Student tabs (Menu, Cart, My Orders), Direct UPI QR checkout flow, Campus ID prompt, and real-time Firestore orders.

import {
  Bell,
  CheckCircle2,
  ClipboardList,
  IdCard,
  LifeBuoy,
  ShoppingBag,
  Tv,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AccountProfileSection } from '../components/AccountProfileSection';
import { AppShell, type NavItem } from '../components/AppShell';
import { StudentCartTab } from '../components/StudentCartTab';
import { StudentCounterTvTab } from '../components/StudentCounterTvTab';
import { StudentHelpReviewsTab } from '../components/StudentHelpReviewsTab';
import { StudentMenuTab } from '../components/StudentMenuTab';
import { StudentOrdersTab } from '../components/StudentOrdersTab';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  cancelOrder,
  cancelPendingOrder,
  commitConfirmedUpiOrder,
  createStudentReview,
  createSupportTicket,
  deleteStudentReview,
  fetchMyPendingOrders,
  isPendingServerOrder,
  listMenuItems,
  placeOrderPendingPayment,
  resolveOwnSupportTicket,
  subscribeMenuItems,
  subscribePublishedReviews,
  subscribeStudentOrders,
  subscribeStudentTickets,
  triggerOrderNotification,
} from '../lib/firestoreApi';
import {
  cancelAndRefundOrderOnEngine,
  fetchQueueInsights,
  makeIdempotencyKey,
} from '../lib/orderEngineClient';
import { confirmDirectUpiPayment, fetchPaymentConfig } from '../lib/paymentClient';
import { fetchStudentTrayReturns, submitStudentTrayReturn } from '../lib/wasteClient';
import type {
  CartLine,
  MenuItem,
  OrderNotificationDelivery,
  OrderQueueInsight,
  OrderRecord,
  OrderRefundRecord,
  OrderStatus,
  PaymentConfig,
  QueueLoadSummary,
  ReviewRecord,
  SupportTicketCategory,
  SupportTicketRecord,
  TrayLeftoverLevel,
  TrayReturnRecord,
} from '../lib/types';

const GUIDE_DISMISSED_KEY = 'mealo_how_it_works_dismissed';
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;

interface StudentHomeProps {
  onLogout: () => void;
  initialTab?: 'menu' | 'cart' | 'orders' | 'tv' | 'help';
  trackedOrderNumber?: string | null;
  onClearTrackedOrder?: () => void;
}

interface LiveStatusAlert {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
}

export function StudentHome({
  onLogout,
  initialTab,
  trackedOrderNumber = null,
  onClearTrackedOrder,
}: StudentHomeProps) {
  const { user, getIdToken, updateContactDetails } = useAuth();
  const { language, t } = useLanguage();

  const [activeTab, setActiveTab] = useState<'menu' | 'cart' | 'orders' | 'tv' | 'help'>(
    () => initialTab ?? 'menu'
  );
  const [showAccount, setShowAccount] = useState(false);

  useEffect(() => {
    if (initialTab === 'orders' || trackedOrderNumber) {
      setShowAccount(false);
      setActiveTab('orders');
    }
  }, [initialTab, trackedOrderNumber]);
  const [showGuide, setShowGuide] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(GUIDE_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [campusIdInput, setCampusIdInput] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [isSavingContact, setIsSavingContact] = useState(false);

  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig | null>(null);

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});
  const [cartBumpTick, setCartBumpTick] = useState(0);
  const [animateCards, setAnimateCards] = useState(true);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [activeCheckoutOrder, setActiveCheckoutOrder] = useState<OrderRecord | null>(null);
  const [activeCheckoutDelivery, setActiveCheckoutDelivery] =
    useState<OrderNotificationDelivery | null>(null);

  const [firestoreOrders, setFirestoreOrders] = useState<OrderRecord[]>([]);
  const [pendingOrders, setPendingOrders] = useState<OrderRecord[]>([]);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [liveAlert, setLiveAlert] = useState<LiveStatusAlert | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'denied'
  );

  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [isReviewsLoading, setIsReviewsLoading] = useState(true);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [isTicketsLoading, setIsTicketsLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [trayReturnsByOrderId, setTrayReturnsByOrderId] = useState<Record<string, TrayReturnRecord>>(
    {}
  );
  const [returningTrayOrderId, setReturningTrayOrderId] = useState<string | null>(null);
  const [insightsByOrderNumber, setInsightsByOrderNumber] = useState<
    Record<string, OrderQueueInsight>
  >({});
  const [refundsByOrderNumber, setRefundsByOrderNumber] = useState<
    Record<string, OrderRefundRecord>
  >({});
  const [queueLoad, setQueueLoad] = useState<QueueLoadSummary | null>(null);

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

  // Real-time Firestore listener on menu items so Admin Out-of-Stock toggles update Student Menu & Cart immediately.
  useEffect(() => {
    if (!user) return;
    setIsMenuLoading(true);
    const unsubscribe = subscribeMenuItems(
      false,
      (liveItems) => {
        setMenuItems(liveItems);
        setMenuError(null);
        setIsMenuLoading(false);
      },
      () => {
        setMenuError(t('errorGeneric'));
        setIsMenuLoading(false);
      }
    );
    return unsubscribe;
  }, [user, t]);

  const loadPaymentConfig = useCallback(async () => {
    if (!user) return;
    const token = await getIdToken();
    const cfg = await fetchPaymentConfig(token);
    if (cfg) {
      setPaymentConfig(cfg);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    void loadPaymentConfig();
  }, [loadPaymentConfig]);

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

              if (
                typeof window !== 'undefined' &&
                'Notification' in window &&
                window.Notification.permission === 'granted'
              ) {
                const statusTitle =
                  order.status === 'ready'
                    ? t('notifOrderReadyTitle')
                    : order.status === 'collected'
                      ? t('notifOrderCollectedTitle')
                      : order.status === 'preparing'
                        ? t('notifOrderPreparingTitle')
                        : order.status === 'received'
                          ? t('paymentConfirmedSuccessNotice')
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

        setFirestoreOrders(liveOrders);
        setActiveCheckoutOrder((prev) => {
          if (!prev) return prev;
          const updated = liveOrders.find(
            (o) =>
              o.id === prev.id ||
              o.order_number === prev.order_number ||
              (prev.confirmed_order_id && o.id === prev.confirmed_order_id)
          );
          return updated ?? prev;
        });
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

  // Live Firestore subscriptions for campus reviews and this student's own help desk tickets.
  useEffect(() => {
    if (!user) return;
    setIsReviewsLoading(true);
    setIsTicketsLoading(true);
    const unsubReviews = subscribePublishedReviews(
      (list) => {
        setReviews(list);
        setReviewsError(null);
        setIsReviewsLoading(false);
      },
      () => {
        setReviewsError(t('errorGeneric'));
        setIsReviewsLoading(false);
      }
    );
    const unsubTickets = subscribeStudentTickets(
      user.uid,
      (list) => {
        setTickets(list);
        setTicketsError(null);
        setIsTicketsLoading(false);
      },
      () => {
        setTicketsError(t('errorGeneric'));
        setIsTicketsLoading(false);
      }
    );
    return () => {
      unsubReviews();
      unsubTickets();
    };
  }, [user, t]);

  const loadPendingOrders = useCallback(async () => {
    if (!user) return;
    const token = await getIdToken();
    const list = await fetchMyPendingOrders(token);
    setPendingOrders(list);
  }, [user, getIdToken]);

  const loadTrayReturns = useCallback(async () => {
    if (!user) return;
    try {
      const token = await getIdToken();
      if (!token) return;
      const { returns } = await fetchStudentTrayReturns(token);
      const map: Record<string, TrayReturnRecord> = {};
      for (const r of returns) {
        map[r.order_id] = r;
      }
      setTrayReturnsByOrderId(map);
    } catch {
      // Non-blocking if tray history fetch fails
    }
  }, [user, getIdToken]);

  const loadQueueInsights = useCallback(async () => {
    if (!user) return;
    const token = await getIdToken();
    const snap = await fetchQueueInsights(token);
    if (!snap) return;
    const insightMap: Record<string, OrderQueueInsight> = {};
    for (const item of snap.insights) {
      insightMap[item.orderNumber] = item;
    }
    const refundMap: Record<string, OrderRefundRecord> = {};
    for (const ref of snap.refunds) {
      refundMap[ref.order_number] = ref;
    }
    setInsightsByOrderNumber(insightMap);
    setRefundsByOrderNumber(refundMap);
    if (snap.queueLoad) {
      setQueueLoad(snap.queueLoad);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    void loadPendingOrders();
    void loadTrayReturns();
    void loadQueueInsights();
  }, [loadPendingOrders, loadTrayReturns, loadQueueInsights, ordersRefreshKey]);

  const hasUnpaidPending = useMemo(
    () =>
      pendingOrders.some((o) => o.status === 'pending_payment') ||
      activeCheckoutOrder?.status === 'pending_payment',
    [pendingOrders, activeCheckoutOrder]
  );

  const hasActiveQueueOrder = useMemo(
    () =>
      firestoreOrders.some((o) => o.status === 'received' || o.status === 'preparing'),
    [firestoreOrders]
  );

  // Poll pending-payment status every 6s while an unpaid order is active (awaiting UPI/counter confirmation).
  useEffect(() => {
    if (!user || !hasUnpaidPending) return;
    const timer = window.setInterval(() => {
      void loadPendingOrders();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [user, hasUnpaidPending, loadPendingOrders]);

  // Refresh live FIFO queue position, queue load & clock-anchored ETA every 10s while in cart or with active kitchen orders.
  useEffect(() => {
    if (!user || (!hasActiveQueueOrder && activeTab !== 'cart')) return;
    void loadQueueInsights();
    const timer = window.setInterval(() => {
      void loadQueueInsights();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [user, hasActiveQueueOrder, activeTab, loadQueueInsights]);

  const orders = useMemo<OrderRecord[]>(() => {
    const confirmedIds = new Set(firestoreOrders.map((o) => o.id));
    const confirmedNumbers = new Set(firestoreOrders.map((o) => o.order_number));
    const uniquePending = pendingOrders.filter(
      (o) =>
        !confirmedNumbers.has(o.order_number) &&
        !(o.confirmed_order_id && confirmedIds.has(o.confirmed_order_id))
    );
    return [...uniquePending, ...firestoreOrders].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
    );
  }, [firestoreOrders, pendingOrders]);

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

    const normalizedCampus = campusIdInput.trim().toUpperCase();
    if (!CAMPUS_ID_RE.test(normalizedCampus)) {
      setContactError(t('errorInvalidCampusId'));
      return;
    }

    setIsSavingContact(true);
    try {
      await updateContactDetails({ campusId: normalizedCampus });
      setCampusIdInput('');
    } catch {
      setContactError(t('errorGeneric'));
    } finally {
      setIsSavingContact(false);
    }
  }

  function handleAddItem(item: MenuItem) {
    if (item.is_available === 0 || item.out_of_stock) return;
    setActiveCheckoutOrder(null);
    setActiveCheckoutDelivery(null);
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
      const target = menuItems.find((item) => item.id === itemId);
      if (!target || target.is_available === 0 || target.out_of_stock) {
        setCartError(t('itemCurrentlyUnavailableMsg'));
        return;
      }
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

  function handleRemoveUnavailableItems() {
    setCartError(null);
    const unavailableIds = new Set(
      menuItems
        .filter((item) => item.is_available === 0 || item.out_of_stock)
        .map((item) => item.id)
    );
    setCartQuantities((prev) => {
      const next: Record<string, number> = {};
      for (const [id, qty] of Object.entries(prev)) {
        if (!unavailableIds.has(id)) {
          next[id] = qty;
        }
      }
      return next;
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

  function mapUpiError(err: unknown): string {
    const code = err instanceof Error ? err.message : '';
    if (code.startsWith('items_unavailable:')) {
      const names = code.slice('items_unavailable:'.length).trim();
      return names
        ? `${t('itemCurrentlyUnavailableMsg')} (${names})`
        : t('itemCurrentlyUnavailableMsg');
    }
    if (code === 'invalid_upi_utr') return t('errorInvalidUpiUtr');
    if (code === 'utr_already_used') return t('errorUtrAlreadyUsed');
    if (code === 'merchant_upi_not_configured') return t('upiNotConfiguredNotice');
    if (code === 'order_not_pending') return t('errorGeneric');
    return t('errorGeneric');
  }

  // Direct UPI confirmation flow:
  // 1) Student scans the exact-amount UPI QR and enters their UPI UTR/Transaction ID.
  // 2) Server validates order ownership, checks UTR uniqueness, records verified UPI transaction, and sends receipt email.
  // 3) Client commits the confirmed paid order atomically to Firestore and links the Firestore ID back to SQLite.
  async function handleConfirmUpiPayment(pendingOrder: OrderRecord, utr = '') {
    if (!user) return;
    setConfirmingOrderId(pendingOrder.id);
    setCartError(null);
    setOrdersError(null);

    try {
      const idToken = await getIdToken();
      if (!idToken) {
        throw new Error('missing_token');
      }

      const confirmed = await confirmDirectUpiPayment({
        idToken,
        pendingOrderId: pendingOrder.id,
        utr,
        language,
      });

      const committed = await commitConfirmedUpiOrder({
        idToken,
        actorUid: user.uid,
        pendingOrder,
        paymentRef: confirmed.paymentRef,
      });

      if (!committed.ok) {
        const names = committed.unavailableItems
          .map((item) => (language === 'hi' ? item.name_hi : item.name_en))
          .join(', ');
        const msg = `${t('errorItemsUnavailable')} ${names}`;
        setCartError(msg);
        setOrdersError(msg);
        await loadMenu();
        return;
      }

      setPendingOrders((prev) => prev.filter((o) => o.id !== pendingOrder.id));
      setActiveCheckoutOrder(committed.order);
      setActiveCheckoutDelivery(confirmed.delivery);
      void loadQueueInsights();
    } catch (err) {
      const msg = mapUpiError(err);
      setCartError(msg);
      setOrdersError(msg);
    } finally {
      setConfirmingOrderId(null);
    }
  }

  async function handlePlaceOrder(params: { paymentMethod: 'upi' | 'cash_counter' }) {
    if (!user || cartLines.length === 0) return;

    // Immediate client-side block if any item in the cart was toggled Out of Stock.
    const outOfStockLines = cartLines.filter(
      (line) => line.item.is_available === 0 || line.item.out_of_stock
    );
    if (outOfStockLines.length > 0) {
      const names = outOfStockLines
        .map((line) => (language === 'hi' ? line.item.name_hi : line.item.name_en))
        .join(', ');
      setCartError(`${t('itemCurrentlyUnavailableMsg')} (${names})`);
      return;
    }

    setCartError(null);
    setIsPlacingOrder(true);
    setActiveCheckoutDelivery(null);

    try {
      const idToken = await getIdToken();
      if (!idToken) {
        setCartError(t('errorGeneric'));
        return;
      }

      const result = await placeOrderPendingPayment({
        idToken,
        customerName: user.name,
        campusId: user.campus_id,
        notifyEmail: user.email,
        orderType: 'online',
        paymentMethod: params.paymentMethod,
        language,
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

      setActiveCheckoutOrder(result.order);
      setActiveCheckoutDelivery(result.delivery);
      setPendingOrders((prev) => [result.order, ...prev.filter((o) => o.id !== result.order.id)]);
      setCartQuantities({});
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
      const idToken = await getIdToken();
      if (isPendingServerOrder(orderId)) {
        if (!idToken) throw new Error('missing_token');
        await cancelPendingOrder(orderId, idToken, language);
        setPendingOrders((prev) => prev.filter((o) => o.id !== orderId));
        if (activeCheckoutOrder?.id === orderId) {
          setActiveCheckoutOrder(null);
          setActiveCheckoutDelivery(null);
        }
        return;
      }

      if (targetOrder && idToken) {
        const engineRes = await cancelAndRefundOrderOnEngine({
          idToken,
          order: targetOrder,
          reason: 'Cancelled by student',
          language,
          idempotencyKey: makeIdempotencyKey(`scancel_${targetOrder.order_number}`),
        });
        if (!engineRes.ok) {
          setOrdersError(t('errorCannotCancel'));
          return;
        }
        if (engineRes.refund && engineRes.refund.refund_amount > 0) {
          const refRecord = engineRes.refund;
          setRefundsByOrderNumber((prev) => ({
            ...prev,
            [refRecord.order_number]: refRecord,
          }));
        }
      }

      await cancelOrder(orderId);
      if (targetOrder) {
        void triggerOrderNotification({
          idToken,
          order: { ...targetOrder, status: 'cancelled' },
          event: 'cancelled',
          language,
          fallbackEmail: user.email,
          fallbackCampusId: user.campus_id,
        });
      }
      void loadQueueInsights();
    } catch {
      setOrdersError(t('errorCannotCancel'));
    } finally {
      setCancellingOrderId(null);
    }
  }

  async function handleReturnTray(
    order: OrderRecord,
    payload: { leftoverLevel: TrayLeftoverLevel; notes: string }
  ): Promise<boolean> {
    if (!user) return false;
    setReturningTrayOrderId(order.id);
    setOrdersError(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('missing_token');
      const { trayReturn } = await submitStudentTrayReturn(token, {
        orderId: order.id,
        orderNumber: order.order_number,
        leftoverLevel: payload.leftoverLevel,
        notes: payload.notes,
      });
      setTrayReturnsByOrderId((prev) => ({
        ...prev,
        [order.id]: trayReturn,
      }));
      return true;
    } catch {
      setOrdersError(t('errorGeneric'));
      return false;
    } finally {
      setReturningTrayOrderId(null);
    }
  }

  async function handleSubmitReview(payload: {
    dishId: string;
    orderNumber: string;
    rating: number;
    comment: string;
  }): Promise<boolean> {
    if (!user) return false;
    try {
      const selectedDish = payload.dishId
        ? menuItems.find((item) => item.id === payload.dishId) ?? null
        : null;
      await createStudentReview({
        userId: user.uid,
        studentName: user.name,
        dish: selectedDish,
        orderNumber: payload.orderNumber || null,
        rating: payload.rating,
        comment: payload.comment,
      });
      return true;
    } catch {
      return false;
    }
  }

  async function handleDeleteReview(reviewId: string): Promise<void> {
    if (!user) return;
    try {
      await deleteStudentReview(reviewId);
    } catch {
      setReviewsError(t('errorGeneric'));
    }
  }

  async function handleSubmitTicket(payload: {
    category: SupportTicketCategory;
    orderNumber: string;
    subject: string;
    message: string;
  }): Promise<string | null> {
    if (!user) return null;
    try {
      return await createSupportTicket({
        userId: user.uid,
        studentName: user.name,
        campusId: user.campus_id,
        category: payload.category,
        orderNumber: payload.orderNumber || null,
        subject: payload.subject,
        message: payload.message,
      });
    } catch {
      return null;
    }
  }

  async function handleResolveTicket(ticketId: string): Promise<void> {
    if (!user) return;
    try {
      await resolveOwnSupportTicket(ticketId);
    } catch {
      setTicketsError(t('errorGeneric'));
    }
  }

  const cartLabel = totalCartCount > 0 ? `${t('navCart')} (${totalCartCount})` : t('navCart');

  const navItems: NavItem[] = [
    {
      id: 'menu',
      label: t('navMenu'),
      icon: <UtensilsCrossed className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'cart',
      label: cartLabel,
      icon: <ShoppingBag className="w-5 h-5" aria-hidden="true" />,
      bumpKey: cartBumpTick,
    },
    {
      id: 'orders',
      label: t('navMyOrders'),
      icon: <ClipboardList className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'tv',
      label: t('navCounterTv'),
      icon: <Tv className="w-5 h-5" aria-hidden="true" />,
    },
    {
      id: 'help',
      label: t('navHelpReviews'),
      icon: <LifeBuoy className="w-5 h-5" aria-hidden="true" />,
    },
  ];

  const needsContactPrompt = Boolean(user && !user.campus_id);

  function renderLiveAlertMessage(alert: LiveStatusAlert): string {
    switch (alert.status) {
      case 'pending_payment':
        return t('paymentPendingTitle');
      case 'preparing':
        return t('notifOrderPreparingTitle');
      case 'ready':
        return t('notifOrderReadyTitle');
      case 'collected':
        return t('notifOrderCollectedTitle');
      case 'cancelled':
        return t('notifOrderCancelledTitle');
      default:
        return t('paymentConfirmedSuccessNotice');
    }
  }

  return (
    <AppShell
      navItems={navItems}
      activeTab={showAccount ? '' : activeTab}
      onTabChange={(tab) => {
        setShowAccount(false);
        if (tab !== 'cart') {
          setActiveCheckoutOrder(null);
          setActiveCheckoutDelivery(null);
        }
        if (tab !== 'orders') {
          onClearTrackedOrder?.();
        }
        setActiveTab(tab as 'menu' | 'cart' | 'orders' | 'tv' | 'help');
      }}
      onOpenAccount={() => setShowAccount((prev) => !prev)}
      accountActive={showAccount}
      onLogout={onLogout}
      variant="mobile-first"
    >
      {showAccount ? (
        <AccountProfileSection onBack={() => setShowAccount(false)} />
      ) : (
      <div key={activeTab} className="mealo-page-fade space-y-5">
        {liveAlert && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              liveAlert.status === 'ready' ||
              liveAlert.status === 'collected' ||
              liveAlert.status === 'received'
                ? 'bg-[#DCF0E6] border-[#1B6B4A]/40 text-[#1B6B4A]'
                : liveAlert.status === 'cancelled'
                  ? 'bg-[#FDECEC] border-[#C03B2B]/40 text-[#C03B2B]'
                  : 'bg-[#FFF9ED] border-[#E5A11E] text-[#1B243B]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {liveAlert.status === 'collected' ||
              liveAlert.status === 'ready' ||
              liveAlert.status === 'received' ? (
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
              <input
                type="text"
                value={campusIdInput}
                onChange={(e) => setCampusIdInput(e.target.value.toUpperCase())}
                placeholder={t('campusIdPlaceholder')}
                aria-label={t('campusIdLabel')}
                className="min-h-[40px] w-40 px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] uppercase tabular-nums"
              />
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
              setActiveCheckoutOrder(null);
              setActiveCheckoutDelivery(null);
              setActiveTab('cart');
            }}
          />
        )}

        {activeTab === 'cart' && (
          <StudentCartTab
            cartLines={cartLines}
            totalAmount={totalCartAmount}
            paymentConfig={paymentConfig}
            queueLoad={queueLoad}
            insightsByOrderNumber={insightsByOrderNumber}
            isPlacing={isPlacingOrder}
            isConfirmingUpi={Boolean(
              activeCheckoutOrder && confirmingOrderId === activeCheckoutOrder.id
            )}
            errorMessage={cartError}
            activeOrder={activeCheckoutOrder}
            activeDelivery={activeCheckoutDelivery}
            onChangeQuantity={handleChangeQuantity}
            onRemoveItem={handleRemoveItem}
            onRemoveUnavailableItems={handleRemoveUnavailableItems}
            onPlaceOrder={(payload) => void handlePlaceOrder(payload)}
            onConfirmUpiPayment={(order, utr) => void handleConfirmUpiPayment(order, utr)}
            onGoToMenu={() => {
              setActiveCheckoutOrder(null);
              setActiveCheckoutDelivery(null);
              setActiveTab('menu');
            }}
            onTrackOrder={() => {
              setActiveCheckoutOrder(null);
              setActiveCheckoutDelivery(null);
              setActiveTab('orders');
            }}
          />
        )}

        {activeTab === 'orders' && (
          <StudentOrdersTab
            orders={orders}
            paymentConfig={paymentConfig}
            isLoading={isOrdersLoading}
            errorMessage={ordersError}
            cancellingId={cancellingOrderId}
            confirmingOrderId={confirmingOrderId}
            trackedOrderNumber={trackedOrderNumber}
            trayReturnsByOrderId={trayReturnsByOrderId}
            returningTrayOrderId={returningTrayOrderId}
            insightsByOrderNumber={insightsByOrderNumber}
            refundsByOrderNumber={refundsByOrderNumber}
            queueLoad={queueLoad}
            onReturnTray={(order, payload) => handleReturnTray(order, payload)}
            onRefresh={() => {
              setOrdersRefreshKey((k) => k + 1);
              void loadPaymentConfig();
              void loadPendingOrders();
              void loadTrayReturns();
              void loadQueueInsights();
            }}
            onConfirmUpiPayment={(order, utr) => void handleConfirmUpiPayment(order, utr)}
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
            onGoToMenu={() => {
              onClearTrackedOrder?.();
              setActiveTab('menu');
            }}
          />
        )}

        {activeTab === 'tv' && (
          <StudentCounterTvTab
            getIdToken={getIdToken}
            onGoToMenu={() => setActiveTab('menu')}
          />
        )}

        {activeTab === 'help' && user && (
          <StudentHelpReviewsTab
            currentUserUid={user.uid}
            menuItems={menuItems}
            orders={orders}
            reviews={reviews}
            tickets={tickets}
            supportEmail={paymentConfig?.merchant?.support_email ?? null}
            isReviewsLoading={isReviewsLoading}
            isTicketsLoading={isTicketsLoading}
            reviewsError={reviewsError}
            ticketsError={ticketsError}
            onSubmitReview={handleSubmitReview}
            onDeleteReview={handleDeleteReview}
            onSubmitTicket={handleSubmitTicket}
            onResolveTicket={handleResolveTicket}
          />
        )}
      </div>
      )}
    </AppShell>
  );
}
