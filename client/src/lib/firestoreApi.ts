// Firestore data access layer with blueprint-aligned payload sanitization and handleFirestoreError wrappers.

import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import type { Language } from '../i18n';
import type { AuthUser, UserRole } from './api';
import { db, handleFirestoreError, OperationType } from './firebase';
import { INITIAL_MENU_ITEMS } from './seedData';
import type {
  AdminReportData,
  MenuItem,
  OrderItemDetail,
  OrderNotificationDelivery,
  OrderRecord,
  OrderStatus,
  WasteReason,
  WasteRecord,
} from './types';

const BOOTSTRAP_ADMIN_EMAIL = 'adityatripathi240815@acropolis.in';
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;
const WHATSAPP_E164_RE = /^\+[1-9]\d{7,14}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_IMAGE_PATH_RE = /^\/images\/menu\/[a-zA-Z0-9._-]+\.webp$/;

export function normalizeWhatsappNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  if (!cleaned) return '';
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  if (/^0[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned.slice(1)}`;
  }
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (WHATSAPP_E164_RE.test(cleaned)) {
    return cleaned;
  }
  return null;
}

function sanitizeWhatsappNumber(raw: string | null | undefined): string {
  if (!raw) return '';
  const normalized = normalizeWhatsappNumber(raw);
  return normalized ?? '';
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (value && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function sanitizeImagePath(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  return SAFE_IMAGE_PATH_RE.test(trimmed) ? trimmed : '';
}

function clampString(raw: string, minLen: number, maxLen: number, fallback = ''): string {
  const trimmed = raw.trim().slice(0, maxLen);
  if (trimmed.length < minLen) return fallback;
  return trimmed;
}

function generateOrderNumber(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(Math.floor(10 + Math.random() * 90));
  return `M${timePart}${randPart}`;
}

function mapUserDoc(docId: string, data: DocumentData): AuthUser {
  return {
    id: docId,
    uid: typeof data.uid === 'string' ? data.uid : docId,
    name: typeof data.name === 'string' ? data.name : 'Campus User',
    campus_id: typeof data.campus_id === 'string' && data.campus_id.length > 0 ? data.campus_id : null,
    whatsapp_number:
      typeof data.whatsapp_number === 'string' && data.whatsapp_number.length > 0
        ? data.whatsapp_number
        : null,
    email: typeof data.email === 'string' ? data.email : '',
    role: data.role === 'admin' || data.role === 'staff' ? data.role : 'student',
    preferred_language: data.preferred_language === 'hi' ? 'hi' : 'en',
    email_verified: Boolean(data.email_verified),
  };
}

function mapMenuDoc(docId: string, data: DocumentData): MenuItem {
  const imagePath = typeof data.image_path === 'string' && data.image_path.length > 0 ? data.image_path : null;
  return {
    id: docId,
    name_en: String(data.name_en ?? ''),
    name_hi: String(data.name_hi ?? ''),
    category_en: String(data.category_en ?? ''),
    category_hi: String(data.category_hi ?? ''),
    price: Number(data.price ?? 0),
    image_path: imagePath,
    is_available: data.is_available === true ? 1 : 0,
    is_active: data.is_active === true ? 1 : 0,
    sort_order: typeof data.sort_order === 'number' ? data.sort_order : 999,
  };
}

function mapOrderDoc(docId: string, data: DocumentData, items: OrderItemDetail[]): OrderRecord {
  const rawUserId = typeof data.user_id === 'string' ? data.user_id : null;
  return {
    id: docId,
    order_number: typeof data.order_number === 'string' ? data.order_number : docId.slice(0, 6).toUpperCase(),
    user_id: rawUserId === 'walk_in' ? null : rawUserId,
    customer_name: typeof data.customer_name === 'string' ? data.customer_name : null,
    campus_id: typeof data.campus_id === 'string' && data.campus_id.length > 0 ? data.campus_id : null,
    notify_email:
      typeof data.notify_email === 'string' && data.notify_email.length > 0 ? data.notify_email : null,
    notify_whatsapp:
      typeof data.notify_whatsapp === 'string' && data.notify_whatsapp.length > 0
        ? data.notify_whatsapp
        : null,
    order_type: data.order_type === 'walk_in' ? 'walk_in' : 'online',
    status: (data.status as OrderStatus) ?? 'received',
    total_amount: Number(data.total_amount ?? 0),
    order_date: typeof data.order_date === 'string' ? data.order_date : undefined,
    items_summary: typeof data.items_summary === 'string' ? data.items_summary : undefined,
    created_at: timestampToIso(data.createdAt),
    updated_at: timestampToIso(data.updatedAt),
    items,
  };
}

function mapOrderItemDoc(docId: string, data: DocumentData): OrderItemDetail {
  return {
    id: docId,
    order_id: String(data.order_id ?? ''),
    item_id: String(data.item_id ?? ''),
    quantity: Number(data.quantity ?? 1),
    unit_price: Number(data.unit_price ?? 0),
    name_en: String(data.name_en ?? ''),
    name_hi: String(data.name_hi ?? ''),
    image_path: typeof data.image_path === 'string' && data.image_path.length > 0 ? data.image_path : null,
  };
}

function mapWasteDoc(docId: string, data: DocumentData): WasteRecord {
  return {
    id: docId,
    waste_date: String(data.waste_date ?? ''),
    item_id: String(data.item_id ?? ''),
    quantity: Number(data.quantity ?? 0),
    reason: (data.reason as WasteReason) ?? 'other',
    created_at: timestampToIso(data.createdAt),
    name_en: String(data.name_en ?? ''),
    name_hi: String(data.name_hi ?? ''),
    logged_by_name: typeof data.logged_by_name === 'string' ? data.logged_by_name : null,
  };
}

// --- User Profile Operations ---

export async function ensureUserProfile(
  firebaseUser: User,
  defaults?: {
    name?: string;
    campusId?: string;
    whatsappNumber?: string;
    preferredLanguage?: Language;
  }
): Promise<AuthUser> {
  const userPath = `users/${firebaseUser.uid}`;
  const userRef = doc(db, 'users', firebaseUser.uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (snap.exists()) {
    return mapUserDoc(snap.id, snap.data());
  }

  const email = (firebaseUser.email || '').trim().toLowerCase().slice(0, 254);
  const rawName = defaults?.name || firebaseUser.displayName || email.split('@')[0] || 'Campus User';
  const safeName = clampString(rawName, 2, 80, 'Campus User');
  const normalizedCampus = (defaults?.campusId || '').trim().toUpperCase();
  const safeCampusId = CAMPUS_ID_RE.test(normalizedCampus) ? normalizedCampus : '';
  const safeWhatsapp = sanitizeWhatsappNumber(defaults?.whatsappNumber);
  const isBootstrap = email === BOOTSTRAP_ADMIN_EMAIL && firebaseUser.emailVerified;
  const preferredLanguage: Language = defaults?.preferredLanguage === 'hi' ? 'hi' : 'en';

  const payload = {
    uid: firebaseUser.uid,
    name: safeName,
    campus_id: safeCampusId,
    whatsapp_number: safeWhatsapp,
    email,
    role: (isBootstrap ? 'admin' : 'student') as UserRole,
    preferred_language: preferredLanguage,
    email_verified: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(userRef, payload);
    const createdSnap = await getDoc(userRef);
    return mapUserDoc(createdSnap.id, createdSnap.data() ?? payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: {
    name?: string;
    campus_id?: string;
    whatsapp_number?: string;
    preferred_language?: Language;
  }
): Promise<void> {
  const userPath = `users/${uid}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof updates.name === 'string') {
    patch.name = clampString(updates.name, 2, 80, 'Campus User');
  }
  if (typeof updates.campus_id === 'string') {
    const normalized = updates.campus_id.trim().toUpperCase();
    patch.campus_id = CAMPUS_ID_RE.test(normalized) ? normalized : '';
  }
  if (typeof updates.whatsapp_number === 'string') {
    patch.whatsapp_number = sanitizeWhatsappNumber(updates.whatsapp_number);
  }
  if (updates.preferred_language === 'en' || updates.preferred_language === 'hi') {
    patch.preferred_language = updates.preferred_language;
  }

  try {
    await updateDoc(doc(db, 'users', uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function listAllUsers(): Promise<AuthUser[]> {
  const path = 'users';
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(200)));
    return snap.docs
      .map((d) => mapUserDoc(d.id, d.data()))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateUserRole(targetUid: string, role: UserRole): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Menu Item Operations ---

export async function listMenuItems(includeInactive: boolean): Promise<MenuItem[]> {
  const path = 'menu_items';
  try {
    const q = includeInactive
      ? query(collection(db, 'menu_items'), limit(150))
      : query(collection(db, 'menu_items'), where('is_active', '==', true), limit(150));

    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapMenuDoc(d.id, d.data()))
      .sort((a, b) => {
        if (b.is_active !== a.is_active) return b.is_active - a.is_active;
        const orderDiff = (a.sort_order ?? 999) - (b.sort_order ?? 999);
        if (orderDiff !== 0) return orderDiff;
        return a.category_en.localeCompare(b.category_en) || a.name_en.localeCompare(b.name_en);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function isMenuSeeded(): Promise<boolean> {
  const path = 'app_meta/menu_seed';
  try {
    const snap = await getDoc(doc(db, 'app_meta', 'menu_seed'));
    return snap.exists() && snap.data()?.menu_seeded === true;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function seedInitialMenu(adminUid: string): Promise<void> {
  const seedMetaRef = doc(db, 'app_meta', 'menu_seed');
  try {
    const existingMeta = await getDoc(seedMetaRef);
    if (existingMeta.exists()) {
      return;
    }

    const batch = writeBatch(db);
    for (const item of INITIAL_MENU_ITEMS) {
      const itemRef = doc(db, 'menu_items', item.id);
      batch.set(itemRef, {
        name_en: item.name_en,
        name_hi: item.name_hi,
        category_en: item.category_en,
        category_hi: item.category_hi,
        price: item.price,
        image_path: sanitizeImagePath(item.image_path),
        is_available: item.is_available,
        is_active: item.is_active,
        sort_order: item.sort_order,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(seedMetaRef, {
      menu_seeded: true,
      seeded_by: adminUid,
      seeded_at: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'menu_items');
  }
}

export async function createMenuItem(payload: {
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path?: string | null;
  is_available: boolean;
}): Promise<void> {
  const path = 'menu_items';
  const safePrice = Math.max(0, Math.min(10000, Math.round(Number(payload.price) * 100) / 100));
  const data = {
    name_en: clampString(payload.name_en, 1, 100, 'Item'),
    name_hi: clampString(payload.name_hi, 1, 100, 'आइटम'),
    category_en: clampString(payload.category_en, 1, 60, 'Snacks'),
    category_hi: clampString(payload.category_hi, 1, 60, 'स्नैक्स'),
    price: safePrice,
    image_path: sanitizeImagePath(payload.image_path),
    is_available: Boolean(payload.is_available),
    is_active: true,
    sort_order: 100,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await addDoc(collection(db, 'menu_items'), data);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMenuItem(
  itemId: string,
  payload: {
    name_en?: string;
    name_hi?: string;
    category_en?: string;
    category_hi?: string;
    price?: number;
    image_path?: string | null;
    is_available?: boolean;
    is_active?: boolean;
  }
): Promise<void> {
  const path = `menu_items/${itemId}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof payload.name_en === 'string') {
    patch.name_en = clampString(payload.name_en, 1, 100, 'Item');
  }
  if (typeof payload.name_hi === 'string') {
    patch.name_hi = clampString(payload.name_hi, 1, 100, 'आइटम');
  }
  if (typeof payload.category_en === 'string') {
    patch.category_en = clampString(payload.category_en, 1, 60, 'Snacks');
  }
  if (typeof payload.category_hi === 'string') {
    patch.category_hi = clampString(payload.category_hi, 1, 60, 'स्नैक्स');
  }
  if (payload.price !== undefined && Number.isFinite(payload.price)) {
    patch.price = Math.max(0, Math.min(10000, Math.round(Number(payload.price) * 100) / 100));
  }
  if (payload.image_path !== undefined) {
    patch.image_path = sanitizeImagePath(payload.image_path);
  }
  if (typeof payload.is_available === 'boolean') {
    patch.is_available = payload.is_available;
  }
  if (typeof payload.is_active === 'boolean') {
    patch.is_active = payload.is_active;
  }

  try {
    await updateDoc(doc(db, 'menu_items', itemId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleMenuAvailability(itemId: string, isAvailable: boolean): Promise<void> {
  const path = `menu_items/${itemId}`;
  try {
    await updateDoc(doc(db, 'menu_items', itemId), {
      is_available: isAvailable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Orders & Line Items Subcollection ---

async function fetchOrderItemsMap(
  orderIds: string[],
  cache: Map<string, OrderItemDetail[]>
): Promise<void> {
  const missingIds = orderIds.filter((id) => !cache.has(id));
  if (missingIds.length === 0) return;

  await Promise.all(
    missingIds.map(async (orderId) => {
      const itemsPath = `orders/${orderId}/items`;
      try {
        const snap = await getDocs(query(collection(db, 'orders', orderId, 'items'), limit(50)));
        const lines = snap.docs
          .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
          .map((d) => mapOrderItemDoc(d.id, d.data()));
        cache.set(orderId, lines);
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, itemsPath);
      }
    })
  );
}

export function subscribeStudentOrders(
  uid: string,
  onData: (orders: OrderRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'orders';
  const itemsCache = new Map<string, OrderItemDetail[]>();
  const q = query(collection(db, 'orders'), where('user_id', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      void (async () => {
        try {
          const orderIds = snapshot.docs.map((d) => d.id);
          await fetchOrderItemsMap(orderIds, itemsCache);
          const mapped = snapshot.docs
            .map((d) => mapOrderDoc(d.id, d.data(), itemsCache.get(d.id) ?? []))
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
          onData(mapped);
        } catch (err) {
          onError(err);
        }
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeStaffOrders(
  onData: (orders: OrderRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'orders';
  const itemsCache = new Map<string, OrderItemDetail[]>();
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'asc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      void (async () => {
        try {
          const orderIds = snapshot.docs.map((d) => d.id);
          await fetchOrderItemsMap(orderIds, itemsCache);
          const mapped = snapshot.docs.map((d) =>
            mapOrderDoc(d.id, d.data(), itemsCache.get(d.id) ?? [])
          );
          onData(mapped);
        } catch (err) {
          onError(err);
        }
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function placeOrderAtomic(params: {
  userId: string;
  customerName: string;
  campusId?: string | null;
  notifyEmail?: string | null;
  notifyWhatsapp?: string | null;
  orderType: 'online' | 'walk_in';
  items: Array<{ itemId: string; quantity: number }>;
}): Promise<
  | { ok: true; order: OrderRecord }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const merged = new Map<string, number>();
  for (const line of params.items) {
    const qty = Math.min(50, Math.max(1, Math.floor(line.quantity)));
    const nextQty = Math.min(50, (merged.get(line.itemId) ?? 0) + qty);
    merged.set(line.itemId, nextQty);
  }

  const normalized = Array.from(merged.entries()).slice(0, 50);
  if (normalized.length === 0) {
    throw new Error('empty_cart');
  }

  // Re-verify live availability and prices from Firestore before committing batch.
  const menuSnaps = await Promise.all(
    normalized.map(async ([itemId]) => {
      try {
        return await getDoc(doc(db, 'menu_items', itemId));
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `menu_items/${itemId}`);
      }
    })
  );

  const unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> = [];
  const verifiedLines: Array<{ item: MenuItem; quantity: number }> = [];
  let totalAmount = 0;
  let itemCount = 0;

  menuSnaps.forEach((snap, idx) => {
    const [itemId, quantity] = normalized[idx];
    if (!snap.exists()) {
      unavailableItems.push({ id: itemId, name_en: itemId, name_hi: itemId });
      return;
    }
    const menuItem = mapMenuDoc(snap.id, snap.data());
    if (menuItem.is_active !== 1 || menuItem.is_available !== 1) {
      unavailableItems.push({
        id: menuItem.id,
        name_en: menuItem.name_en,
        name_hi: menuItem.name_hi,
      });
      return;
    }
    totalAmount += menuItem.price * quantity;
    itemCount += quantity;
    verifiedLines.push({ item: menuItem, quantity });
  });

  if (unavailableItems.length > 0) {
    return { ok: false, unavailableItems };
  }

  const orderDate = getTodayIsoDate();
  const orderNumber = generateOrderNumber();
  const ownerId = params.orderType === 'walk_in' ? 'walk_in' : params.userId;
  const safeCustomerName = clampString(
    params.customerName || (params.orderType === 'walk_in' ? 'Walk-in' : 'Student'),
    1,
    80,
    params.orderType === 'walk_in' ? 'Walk-in' : 'Student'
  );
  const rawCampus = (params.campusId || '').trim().toUpperCase();
  const safeCampusId = CAMPUS_ID_RE.test(rawCampus) ? rawCampus : '';
  const rawEmail = (params.notifyEmail || '').trim().toLowerCase().slice(0, 254);
  const safeNotifyEmail = EMAIL_RE.test(rawEmail) ? rawEmail : '';
  const safeNotifyWhatsapp = sanitizeWhatsappNumber(params.notifyWhatsapp);

  const itemsSummary = clampString(
    verifiedLines.map((l) => `${l.item.name_en} x${l.quantity}`).join('; '),
    1,
    500,
    'Order items'
  );

  const orderRef = doc(collection(db, 'orders'));
  const batch = writeBatch(db);

  batch.set(orderRef, {
    order_number: orderNumber,
    user_id: ownerId,
    customer_name: safeCustomerName,
    campus_id: safeCampusId,
    notify_email: safeNotifyEmail,
    notify_whatsapp: safeNotifyWhatsapp,
    order_type: params.orderType,
    status: 'received',
    total_amount: Math.round(totalAmount * 100) / 100,
    order_date: orderDate,
    item_count: Math.min(250, itemCount),
    items_summary: itemsSummary,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const createdItems: OrderItemDetail[] = [];
  verifiedLines.forEach((line, index) => {
    const lineId = `line_${index}`;
    const lineRef = doc(db, 'orders', orderRef.id, 'items', lineId);
    const safeImg = sanitizeImagePath(line.item.image_path);
    batch.set(lineRef, {
      order_id: orderRef.id,
      order_owner_id: ownerId,
      order_date: orderDate,
      item_id: line.item.id,
      name_en: clampString(line.item.name_en, 1, 100, 'Item'),
      name_hi: clampString(line.item.name_hi, 1, 100, 'आइटम'),
      image_path: safeImg,
      quantity: line.quantity,
      unit_price: line.item.price,
    });
    createdItems.push({
      id: lineId,
      order_id: orderRef.id,
      item_id: line.item.id,
      quantity: line.quantity,
      unit_price: line.item.price,
      name_en: line.item.name_en,
      name_hi: line.item.name_hi,
      image_path: safeImg || null,
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderRef.id}`);
  }

  const nowIso = new Date().toISOString();
  return {
    ok: true,
    order: {
      id: orderRef.id,
      order_number: orderNumber,
      user_id: ownerId === 'walk_in' ? null : ownerId,
      customer_name: safeCustomerName,
      campus_id: safeCampusId || null,
      notify_email: safeNotifyEmail || null,
      notify_whatsapp: safeNotifyWhatsapp || null,
      order_type: params.orderType,
      status: 'received',
      total_amount: Math.round(totalAmount * 100) / 100,
      order_date: orderDate,
      items_summary: itemsSummary,
      created_at: nowIso,
      updated_at: nowIso,
      items: createdItems,
    },
  };
}

export function formatOrderBillText(order: OrderRecord, language: Language): string {
  const isHindi = language === 'hi';
  const statusLabel = (() => {
    switch (order.status) {
      case 'received':
        return isHindi ? 'ऑर्डर मिल गया' : 'Received';
      case 'preparing':
        return isHindi ? 'तैयार हो रहा है' : 'Preparing';
      case 'ready':
        return isHindi ? 'तैयार है (काउंटर से लें)' : 'Ready for pickup';
      case 'collected':
        return isHindi ? 'पूरा हो गया (ले लिया गया)' : 'Completed & Collected';
      case 'cancelled':
        return isHindi ? 'रद्द किया गया' : 'Cancelled';
    }
  })();

  const itemLines = order.items
    .map((line) => {
      const name = isHindi ? line.name_hi : line.name_en;
      const lineTotal = Math.round(line.unit_price * line.quantity * 100) / 100;
      return `• ${name} × ${line.quantity} — ₹${lineTotal}`;
    })
    .join('\n');

  return [
    isHindi ? `MEALO डिजिटल बिल और टोकन #${order.order_number}` : `MEALO Digital Bill & Token #${order.order_number}`,
    `${isHindi ? 'स्थिति' : 'Status'}: ${statusLabel}`,
    `${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}: ${order.id}`,
    order.campus_id ? `${isHindi ? 'कैंपस आईडी' : 'Campus ID'}: ${order.campus_id}` : '',
    order.customer_name ? `${isHindi ? 'ग्राहक' : 'Customer'}: ${order.customer_name}` : '',
    order.notify_email ? `${isHindi ? 'ईमेल' : 'Email'}: ${order.notify_email}` : '',
    order.notify_whatsapp ? `WhatsApp: ${order.notify_whatsapp}` : '',
    '',
    itemLines,
    '',
    `${isHindi ? 'कुल राशि' : 'Total'}: ₹${order.total_amount} (${isHindi ? 'पिकअप पर भुगतान' : 'Pay at pickup'})`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildWhatsappBillUrl(order: OrderRecord, language: Language): string {
  const text = formatOrderBillText(order, language);
  const digits = order.notify_whatsapp ? order.notify_whatsapp.replace(/^\+/, '') : '';
  return digits
    ? `https://wa.me/${encodeURIComponent(digits)}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export async function triggerOrderNotification(params: {
  idToken: string | null;
  order: OrderRecord;
  event: 'received' | 'ready' | 'collected' | 'cancelled';
  language: Language;
  fallbackEmail?: string | null;
  fallbackWhatsapp?: string | null;
  fallbackCampusId?: string | null;
}): Promise<OrderNotificationDelivery | null> {
  const { idToken, order, event, language } = params;
  if (!idToken) return null;

  const recipientEmail = (order.notify_email || params.fallbackEmail || '').trim().toLowerCase();
  const recipientWhatsapp = sanitizeWhatsappNumber(order.notify_whatsapp || params.fallbackWhatsapp);
  const campusId = (order.campus_id || params.fallbackCampusId || '').trim().toUpperCase();

  if (!recipientEmail && !recipientWhatsapp) {
    return null;
  }

  try {
    const response = await fetch('/api/notifications/order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        event,
        orderId: order.id,
        orderNumber: order.order_number,
        orderType: order.order_type,
        customerName: order.customer_name || (order.order_type === 'walk_in' ? 'Walk-in' : 'Student'),
        campusId,
        recipientEmail,
        recipientWhatsapp,
        totalAmount: order.total_amount,
        orderDate: order.order_date || getTodayIsoDate(),
        language,
        items: order.items.map((line) => ({
          name: language === 'hi' ? line.name_hi : line.name_en,
          quantity: line.quantity,
          unitPrice: line.unit_price,
        })),
      }),
    });

    if (!response.ok) return null;
    return (await response.json()) as OrderNotificationDelivery;
  } catch {
    return null;
  }
}

const NEXT_STATUS: Record<string, OrderStatus | undefined> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected',
};

export async function advanceOrderStatus(orderId: string, currentStatus: OrderStatus): Promise<void> {
  const nextStatus = NEXT_STATUS[currentStatus];
  if (!nextStatus) {
    throw new Error('cannot_advance_order');
  }
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelOrder(orderId: string): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Waste Records ---

export async function listTodayWasteRecords(todayDate: string): Promise<WasteRecord[]> {
  const path = 'waste_records';
  try {
    const snap = await getDocs(
      query(collection(db, 'waste_records'), where('waste_date', '==', todayDate), limit(150))
    );
    return snap.docs
      .map((d) => mapWasteDoc(d.id, d.data()))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createWasteRecord(params: {
  item: MenuItem;
  quantity: number;
  reason: WasteReason;
  loggedByUid: string;
  loggedByName: string;
}): Promise<WasteRecord> {
  const path = 'waste_records';
  const wasteDate = getTodayIsoDate();
  const safeQuantity = Math.max(1, Math.min(500, Math.floor(params.quantity)));
  const safeLogger = clampString(params.loggedByName, 1, 80, 'Staff');

  const payload = {
    waste_date: wasteDate,
    item_id: params.item.id,
    name_en: clampString(params.item.name_en, 1, 100, 'Item'),
    name_hi: clampString(params.item.name_hi, 1, 100, 'आइटम'),
    quantity: safeQuantity,
    reason: params.reason,
    logged_by: params.loggedByUid,
    logged_by_name: safeLogger,
    createdAt: serverTimestamp(),
  };

  try {
    const ref = await addDoc(collection(db, 'waste_records'), payload);
    return {
      id: ref.id,
      waste_date: wasteDate,
      item_id: params.item.id,
      quantity: safeQuantity,
      reason: params.reason,
      created_at: new Date().toISOString(),
      name_en: params.item.name_en,
      name_hi: params.item.name_hi,
      logged_by_name: safeLogger,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Admin Reports & CSV Exports ---

export async function fetchAdminReportData(selectedDate: string): Promise<AdminReportData> {
  const baseDate = new Date(`${selectedDate}T00:00:00Z`);
  const sevenDaysAgo = new Date(baseDate);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
  const startDate = sevenDaysAgo.toISOString().slice(0, 10);

  let orderDocs;
  try {
    const ordersSnap = await getDocs(
      query(
        collection(db, 'orders'),
        where('order_date', '>=', startDate),
        where('order_date', '<=', selectedDate),
        limit(500)
      )
    );
    orderDocs = ordersSnap.docs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }

  let wasteSnap;
  try {
    wasteSnap = await getDocs(
      query(collection(db, 'waste_records'), where('waste_date', '==', selectedDate), limit(200))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'waste_records');
  }

  const statusCounts: Record<OrderStatus, number> = {
    received: 0,
    preparing: 0,
    ready: 0,
    collected: 0,
    cancelled: 0,
  };
  const countsByDay = new Map<string, number>();
  let ordersToday = 0;
  let revenueToday = 0;
  const nonCancelledSelectedIds: string[] = [];

  for (const docSnap of orderDocs) {
    const data = docSnap.data();
    const orderDate = String(data.order_date ?? '');
    if (orderDate) {
      countsByDay.set(orderDate, (countsByDay.get(orderDate) ?? 0) + 1);
    }
    if (orderDate === selectedDate) {
      ordersToday += 1;
      const status = (data.status as OrderStatus) ?? 'received';
      if (status in statusCounts) {
        statusCounts[status] += 1;
      }
      if (status !== 'cancelled') {
        revenueToday += Number(data.total_amount ?? 0);
        nonCancelledSelectedIds.push(docSnap.id);
      }
    }
  }

  const itemTotals = new Map<
    string,
    { id: string; name_en: string; name_hi: string; total_quantity: number; total_sales: number }
  >();

  await Promise.all(
    nonCancelledSelectedIds.map(async (orderId) => {
      try {
        const itemsSnap = await getDocs(query(collection(db, 'orders', orderId, 'items'), limit(50)));
        for (const lineSnap of itemsSnap.docs) {
          const line = lineSnap.data();
          const itemId = String(line.item_id ?? '');
          const qty = Number(line.quantity ?? 0);
          const sales = qty * Number(line.unit_price ?? 0);
          const existing = itemTotals.get(itemId) ?? {
            id: itemId,
            name_en: String(line.name_en ?? ''),
            name_hi: String(line.name_hi ?? ''),
            total_quantity: 0,
            total_sales: 0,
          };
          existing.total_quantity += qty;
          existing.total_sales += sales;
          itemTotals.set(itemId, existing);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, `orders/${orderId}/items`);
      }
    })
  );

  const topItems = Array.from(itemTotals.values())
    .sort((a, b) => b.total_quantity - a.total_quantity || a.name_en.localeCompare(b.name_en))
    .slice(0, 5);

  const wasteEntries = wasteSnap.docs
    .map((d) => mapWasteDoc(d.id, d.data()))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const wasteReasonMap = new Map<WasteReason, { reason: WasteReason; total_quantity: number; entry_count: number }>();
  for (const entry of wasteEntries) {
    const existing = wasteReasonMap.get(entry.reason) ?? {
      reason: entry.reason,
      total_quantity: 0,
      entry_count: 0,
    };
    existing.total_quantity += entry.quantity;
    existing.entry_count += 1;
    wasteReasonMap.set(entry.reason, existing);
  }

  const wasteByReason = Array.from(wasteReasonMap.values()).sort(
    (a, b) => b.total_quantity - a.total_quantity
  );

  const ordersPerDay: Array<{ date: string; count: number }> = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(baseDate);
    d.setUTCDate(d.getUTCDate() - offset);
    const isoDay = d.toISOString().slice(0, 10);
    ordersPerDay.push({ date: isoDay, count: countsByDay.get(isoDay) ?? 0 });
  }

  return {
    selectedDate,
    ordersToday,
    revenueToday: Math.round(revenueToday * 100) / 100,
    statusCounts,
    topItems,
    wasteByReason,
    wasteEntries,
    ordersPerDay,
  };
}

function csvEscape(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function exportOrdersCsvString(users: AuthUser[]): Promise<string> {
  const emailByUid = new Map(users.map((u) => [u.uid, u.email]));
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(500)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }

  const header = [
    'Order Number',
    'Created At',
    'Order Type',
    'Status',
    'Total (INR)',
    'Customer Name',
    'Customer Email',
    'Items',
  ];
  const lines = [header.map(csvEscape).join(',')];

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const uid = typeof data.user_id === 'string' ? data.user_id : '';
    const email = uid === 'walk_in' ? '' : (emailByUid.get(uid) ?? '');
    lines.push(
      [
        data.order_number ?? docSnap.id,
        timestampToIso(data.createdAt),
        data.order_type ?? 'online',
        data.status ?? 'received',
        data.total_amount ?? 0,
        data.customer_name ?? 'Walk-in',
        email,
        data.items_summary ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return lines.join('\n');
}

export async function exportWasteCsvString(): Promise<string> {
  let snap;
  try {
    snap = await getDocs(
      query(collection(db, 'waste_records'), orderBy('createdAt', 'desc'), limit(500))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'waste_records');
  }

  const header = [
    'Waste ID',
    'Waste Date',
    'Item (EN)',
    'Item (HI)',
    'Quantity',
    'Reason',
    'Logged By',
    'Logged At',
  ];
  const lines = [header.map(csvEscape).join(',')];

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    lines.push(
      [
        docSnap.id,
        data.waste_date ?? '',
        data.name_en ?? '',
        data.name_hi ?? '',
        data.quantity ?? 0,
        data.reason ?? '',
        data.logged_by_name ?? '',
        timestampToIso(data.createdAt),
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return lines.join('\n');
}
