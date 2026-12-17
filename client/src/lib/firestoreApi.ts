// Firestore data access layer with blueprint-aligned payload sanitization and handleFirestoreError wrappers.

import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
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
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  computeOrderPrepSummary,
  formatOrderEstimatedPrep,
  inferMenuItemMeta,
} from './menuDefaults';
import { makeIdempotencyKey } from './orderEngineClient';
import { INITIAL_MENU_ITEMS } from './seedData';
import type {
  AdminReportData,
  MenuItem,
  MenuItemType,
  OrderItemDetail,
  OrderNotificationDelivery,
  OrderRecord,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ReviewRecord,
  SupportTicketCategory,
  SupportTicketRecord,
  SupportTicketStatus,
  WasteReason,
  WasteRecord,
} from './types';
import { fetchAdminWasteRecords } from './wasteClient';

export type OrderEmailEvent =
  | 'payment_pending'
  | 'received'
  | 'preparing'
  | 'ready'
  | 'collected'
  | 'cancelled';

const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'adityatripathi8989@gmail.com',
  'adityatripathi240815@acropolis.in',
]);
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_IMAGE_PATH_RE = /^\/images\/menu\/[a-zA-Z0-9._-]+\.webp$/;
const PAYMENT_REF_STRIP_RE = /[^A-Za-z0-9_\- ]/g;
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>([
  'upi',
  'card',
  'campus_wallet',
  'cash_counter',
]);

export function sanitizePaymentRef(raw: string): string {
  return raw.replace(PAYMENT_REF_STRIP_RE, '').trim().slice(0, 64);
}

export function generatePaymentRef(method: PaymentMethod): string {
  const prefix =
    method === 'upi'
      ? 'UPI'
      : method === 'card'
        ? 'CARD'
        : method === 'campus_wallet'
          ? 'WALLET'
          : 'CASH';
  const ts = String(Date.now()).slice(-6);
  const rand = String(Math.floor(100 + Math.random() * 900));
  return `${prefix}-${ts}${rand}`;
}

const SUMMARY_PAY_TAG_RE =
  /\s*\|\s*PAY:(upi|card|campus_wallet|cash_counter)\|REF:([A-Za-z0-9_\- ]{1,64})$/;

function encodePaymentMetaInSummary(
  baseSummary: string,
  paymentMethod: PaymentMethod,
  paymentRef: string
): string {
  const safeRef = sanitizePaymentRef(paymentRef) || generatePaymentRef(paymentMethod);
  const suffix = ` | PAY:${paymentMethod}|REF:${safeRef}`;
  const maxBase = Math.max(1, 500 - suffix.length);
  const trimmedBase = clampString(baseSummary, 1, maxBase, 'Order items');
  return `${trimmedBase}${suffix}`;
}

function parsePaymentMetaFromSummary(rawSummary: string): {
  cleanSummary: string;
  paymentMethod: PaymentMethod | null;
  paymentRef: string;
} {
  const match = rawSummary.match(SUMMARY_PAY_TAG_RE);
  if (!match) {
    return { cleanSummary: rawSummary, paymentMethod: null, paymentRef: '' };
  }
  const method = match[1] as PaymentMethod;
  const ref = match[2].trim();
  const cleanSummary = rawSummary.slice(0, match.index).trim();
  return {
    cleanSummary: cleanSummary || rawSummary,
    paymentMethod: VALID_PAYMENT_METHODS.has(method) ? method : null,
    paymentRef: ref,
  };
}

export function isPendingServerOrder(orderId: string): boolean {
  return orderId.startsWith('pend_');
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
  const role: UserRole =
    data.role === 'admin' || data.role === 'staff' || data.role === 'waste_collector'
      ? data.role
      : 'student';
  const staffVerified = data.staff_verified === true;
  const verificationStatus =
    data.verification_status === 'verified' ||
    data.verification_status === 'rejected' ||
    data.verification_status === 'pending'
      ? data.verification_status
      : role === 'staff'
        ? staffVerified
          ? 'verified'
          : 'pending'
        : undefined;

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
    role,
    preferred_language: data.preferred_language === 'hi' ? 'hi' : 'en',
    email_verified: Boolean(data.email_verified),
    staff_verified: role === 'staff' ? staffVerified : undefined,
    verification_status: verificationStatus,
    verified_by: typeof data.verified_by === 'string' && data.verified_by.length > 0 ? data.verified_by : null,
  };
}

function mapMenuDoc(docId: string, data: DocumentData): MenuItem {
  const imagePath = typeof data.image_path === 'string' && data.image_path.length > 0 ? data.image_path : null;
  const nameEn = String(data.name_en ?? '');
  const inferred = inferMenuItemMeta(nameEn);
  const outOfStock = data.out_of_stock === true || data.is_available === false;
  const itemType: MenuItemType =
    data.item_type === 'made_to_order' || data.item_type === 'ready_to_serve'
      ? data.item_type
      : inferred.item_type;
  const prepTimeMinutes =
    itemType === 'ready_to_serve'
      ? 0
      : typeof data.prep_time_minutes === 'number' &&
          Number.isFinite(data.prep_time_minutes) &&
          data.prep_time_minutes > 0
        ? Math.min(180, Math.round(data.prep_time_minutes))
        : inferred.prep_time_minutes || 10;
  const description =
    typeof data.description === 'string' && data.description.trim().length > 0
      ? data.description.trim()
      : inferred.description;

  return {
    id: docId,
    name_en: nameEn,
    name_hi: String(data.name_hi ?? ''),
    category_en: String(data.category_en ?? ''),
    category_hi: String(data.category_hi ?? ''),
    price: Number(data.price ?? 0),
    image_path: imagePath,
    is_available: outOfStock ? 0 : 1,
    out_of_stock: outOfStock,
    item_type: itemType,
    prep_time_minutes: prepTimeMinutes,
    description,
    is_active: data.is_active === true ? 1 : 0,
    sort_order: typeof data.sort_order === 'number' ? data.sort_order : 999,
  };
}

function mapOrderDoc(docId: string, data: DocumentData, items: OrderItemDetail[]): OrderRecord {
  const rawUserId = typeof data.user_id === 'string' ? data.user_id : null;
  const status = (data.status as OrderStatus) ?? 'received';
  const rawSummary = typeof data.items_summary === 'string' ? data.items_summary : '';
  const parsedMeta = parsePaymentMetaFromSummary(rawSummary);

  const rawMethod =
    typeof data.payment_method === 'string'
      ? data.payment_method
      : (parsedMeta.paymentMethod ?? 'cash_counter');
  const paymentMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(rawMethod as PaymentMethod)
    ? (rawMethod as PaymentMethod)
    : 'cash_counter';
  const paymentStatus: PaymentStatus =
    data.payment_status === 'pending' || status === 'pending_payment' ? 'pending' : 'paid';
  const paymentRef =
    typeof data.payment_ref === 'string' && data.payment_ref.length > 0
      ? data.payment_ref
      : parsedMeta.paymentRef;

  const computedPrep = computeOrderPrepSummary(items);
  const estimatedPrepMinutes =
    typeof data.estimated_prep_minutes === 'number' && Number.isFinite(data.estimated_prep_minutes)
      ? Math.max(0, Math.round(data.estimated_prep_minutes))
      : computedPrep.estimatedPrepMinutes;
  const hasMadeToOrder =
    typeof data.has_made_to_order === 'boolean'
      ? data.has_made_to_order
      : estimatedPrepMinutes > 0 || computedPrep.hasMadeToOrder;

  return {
    id: docId,
    order_number: typeof data.order_number === 'string' ? data.order_number : docId.slice(0, 6).toUpperCase(),
    user_id: rawUserId === 'walk_in' ? null : rawUserId,
    customer_name: typeof data.customer_name === 'string' ? data.customer_name : null,
    campus_id: typeof data.campus_id === 'string' && data.campus_id.length > 0 ? data.campus_id : null,
    notify_email:
      typeof data.notify_email === 'string' && data.notify_email.length > 0 ? data.notify_email : null,
    order_type: data.order_type === 'walk_in' ? 'walk_in' : 'online',
    status,
    payment_method: paymentMethod,
    payment_status: paymentStatus,
    payment_ref: paymentRef,
    total_amount: Number(data.total_amount ?? 0),
    order_date: typeof data.order_date === 'string' ? data.order_date : undefined,
    items_summary: parsedMeta.cleanSummary || undefined,
    estimated_prep_minutes: estimatedPrepMinutes,
    has_made_to_order: hasMadeToOrder,
    created_at: timestampToIso(data.createdAt),
    updated_at: timestampToIso(data.updatedAt),
    items,
  };
}

function mapOrderItemDoc(docId: string, data: DocumentData): OrderItemDetail {
  const nameEn = String(data.name_en ?? '');
  const inferred = inferMenuItemMeta(nameEn);
  const itemType: MenuItemType =
    data.item_type === 'made_to_order' || data.item_type === 'ready_to_serve'
      ? data.item_type
      : inferred.item_type;
  const prepTimeMinutes =
    itemType === 'ready_to_serve'
      ? 0
      : typeof data.prep_time_minutes === 'number' && Number.isFinite(data.prep_time_minutes)
        ? Math.max(1, Math.min(180, Math.round(data.prep_time_minutes)))
        : inferred.prep_time_minutes || 10;

  return {
    id: docId,
    order_id: String(data.order_id ?? ''),
    item_id: String(data.item_id ?? ''),
    quantity: Number(data.quantity ?? 1),
    unit_price: Number(data.unit_price ?? 0),
    name_en: nameEn,
    name_hi: String(data.name_hi ?? ''),
    image_path: typeof data.image_path === 'string' && data.image_path.length > 0 ? data.image_path : null,
    item_type: itemType,
    prep_time_minutes: prepTimeMinutes,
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
    preferredLanguage?: Language;
    role?: 'student' | 'staff' | 'waste_collector';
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

  const email = (firebaseUser.email || '').trim().toLowerCase().slice(0, 254);
  const isBootstrap = BOOTSTRAP_ADMIN_EMAILS.has(email) && firebaseUser.emailVerified;

  if (snap.exists()) {
    const existingProfile = mapUserDoc(snap.id, snap.data());
    if (isBootstrap && existingProfile.role !== 'admin') {
      try {
        await updateDoc(userRef, {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
        return { ...existingProfile, role: 'admin' };
      } catch {
        return { ...existingProfile, role: 'admin' };
      }
    }
    return existingProfile;
  }

  const rawName = defaults?.name || firebaseUser.displayName || email.split('@')[0] || 'Campus User';
  const safeName = clampString(rawName, 2, 80, 'Campus User');
  const normalizedCampus = (defaults?.campusId || '').trim().toUpperCase();
  const safeCampusId = CAMPUS_ID_RE.test(normalizedCampus) ? normalizedCampus : '';
  const preferredLanguage: Language = defaults?.preferredLanguage === 'hi' ? 'hi' : 'en';
  const initialRole: UserRole = isBootstrap
    ? 'admin'
    : defaults?.role === 'staff' && safeCampusId.length >= 4
      ? 'staff'
      : defaults?.role === 'waste_collector'
        ? 'waste_collector'
        : 'student';

  const payload: Record<string, unknown> = {
    uid: firebaseUser.uid,
    name: safeName,
    campus_id: safeCampusId,
    whatsapp_number: '',
    email,
    role: initialRole,
    preferred_language: preferredLanguage,
    email_verified: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (initialRole === 'staff') {
    payload.staff_verified = false;
    payload.verification_status = 'pending';
    payload.verified_by = '';
    payload.verified_at = null;
  }

  try {
    await setDoc(userRef, payload);
    const createdSnap = await getDoc(userRef);
    return mapUserDoc(createdSnap.id, createdSnap.data() ?? payload);
  } catch (error) {
    if (isBootstrap) {
      try {
        const fallbackPayload = { ...payload, role: 'student' as UserRole };
        await setDoc(userRef, fallbackPayload);
        const createdSnap = await getDoc(userRef);
        const mapped = mapUserDoc(createdSnap.id, createdSnap.data() ?? fallbackPayload);
        return { ...mapped, role: 'admin' };
      } catch (fallbackError) {
        handleFirestoreError(fallbackError, OperationType.CREATE, userPath);
      }
    }
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }
}

const E164_PHONE_RE = /^\+[1-9]\d{7,14}$/;

export function normalizeAccountPhoneInput(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return '';
  if (E164_PHONE_RE.test(cleaned)) return cleaned;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^0\d{10}$/.test(cleaned)) return `+91${cleaned.slice(1)}`;
  if (/^91\d{10}$/.test(cleaned)) return `+${cleaned}`;
  return null;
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
    const normalizedPhone = normalizeAccountPhoneInput(updates.whatsapp_number);
    if (normalizedPhone === null) {
      throw new Error('invalid_phone_number');
    }
    patch.whatsapp_number = normalizedPhone;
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

export async function updateUserRole(
  targetUid: string,
  role: UserRole,
  adminEmail = ''
): Promise<void> {
  const path = `users/${targetUid}`;
  const patch: Record<string, unknown> = {
    role,
    updatedAt: serverTimestamp(),
  };
  if (role === 'staff') {
    patch.staff_verified = true;
    patch.verification_status = 'verified';
    patch.verified_by = adminEmail.trim().slice(0, 254) || 'Admin';
    patch.verified_at = serverTimestamp();
  } else {
    patch.staff_verified = false;
  }

  try {
    await updateDoc(doc(db, 'users', targetUid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function verifyStaffUser(
  targetUid: string,
  status: 'verified' | 'rejected',
  adminEmail: string
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      role: 'staff',
      staff_verified: status === 'verified',
      verification_status: status,
      verified_by: adminEmail.trim().slice(0, 254) || 'Admin',
      verified_at: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Menu Item Operations ---

function sortMenuItems(items: MenuItem[]): MenuItem[] {
  return items.sort((a, b) => {
    if (b.is_active !== a.is_active) return b.is_active - a.is_active;
    const orderDiff = (a.sort_order ?? 999) - (b.sort_order ?? 999);
    if (orderDiff !== 0) return orderDiff;
    return a.category_en.localeCompare(b.category_en) || a.name_en.localeCompare(b.name_en);
  });
}

export async function listMenuItems(includeInactive: boolean): Promise<MenuItem[]> {
  const path = 'menu_items';
  try {
    const q = includeInactive
      ? query(collection(db, 'menu_items'), limit(150))
      : query(collection(db, 'menu_items'), where('is_active', '==', true), limit(150));

    const snap = await getDocs(q);
    return sortMenuItems(snap.docs.map((d) => mapMenuDoc(d.id, d.data())));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeMenuItems(
  includeInactive: boolean,
  onData: (items: MenuItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'menu_items';
  const q = includeInactive
    ? query(collection(db, 'menu_items'), limit(150))
    : query(collection(db, 'menu_items'), where('is_active', '==', true), limit(150));

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = sortMenuItems(snapshot.docs.map((d) => mapMenuDoc(d.id, d.data())));
      onData(mapped);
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

export async function syncMenuAvailabilityToServer(
  idToken: string | null,
  items: MenuItem[]
): Promise<void> {
  if (!idToken || items.length === 0) return;
  try {
    await fetch('/api/admin/menu/sync-availability', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        items: items.map((item) => ({
          itemId: item.id,
          nameEn: item.name_en,
          nameHi: item.name_hi,
          itemType: item.item_type,
          prepTimeMinutes: item.prep_time_minutes,
          outOfStock: item.out_of_stock || item.is_available === 0,
          isActive: item.is_active === 1,
        })),
      }),
    });
  } catch {
    // Non-fatal background mirror sync; Firestore remains authoritative.
  }
}

export async function syncSingleMenuAvailabilityToServer(
  idToken: string | null,
  params: {
    itemId: string;
    outOfStock: boolean;
    isActive?: boolean;
    nameEn?: string;
    nameHi?: string;
    itemType?: MenuItemType;
    prepTimeMinutes?: number;
  }
): Promise<void> {
  if (!idToken) return;
  try {
    await fetch(`/api/admin/menu/${encodeURIComponent(params.itemId)}/availability`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        outOfStock: params.outOfStock,
        isActive: params.isActive,
        nameEn: params.nameEn,
        nameHi: params.nameHi,
        itemType: params.itemType,
        prepTimeMinutes: params.prepTimeMinutes,
      }),
    });
  } catch {
    // Non-fatal mirror sync.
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
        out_of_stock: !item.is_available,
        item_type: item.item_type,
        prep_time_minutes: item.item_type === 'ready_to_serve' ? 0 : item.prep_time_minutes,
        description: clampString(item.description, 0, 300, ''),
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
  item_type?: MenuItemType;
  prep_time_minutes?: number;
  description?: string;
}): Promise<string> {
  const path = 'menu_items';
  const safePrice = Math.max(0, Math.min(10000, Math.round(Number(payload.price) * 100) / 100));
  const safeNameEn = clampString(payload.name_en, 1, 100, 'Item');
  const inferred = inferMenuItemMeta(safeNameEn);
  const itemType: MenuItemType =
    payload.item_type === 'made_to_order' || payload.item_type === 'ready_to_serve'
      ? payload.item_type
      : inferred.item_type;
  const prepTimeMinutes =
    itemType === 'ready_to_serve'
      ? 0
      : Math.max(1, Math.min(180, Math.round(Number(payload.prep_time_minutes) || inferred.prep_time_minutes || 10)));
  const isAvailable = Boolean(payload.is_available);

  const data = {
    name_en: safeNameEn,
    name_hi: clampString(payload.name_hi, 1, 100, 'आइटम'),
    category_en: clampString(payload.category_en, 1, 60, 'Snacks'),
    category_hi: clampString(payload.category_hi, 1, 60, 'स्नैक्स'),
    price: safePrice,
    image_path: sanitizeImagePath(payload.image_path),
    is_available: isAvailable,
    out_of_stock: !isAvailable,
    item_type: itemType,
    prep_time_minutes: prepTimeMinutes,
    description: clampString(payload.description ?? '', 0, 300, ''),
    is_active: true,
    sort_order: 100,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const created = await addDoc(collection(db, 'menu_items'), data);
    return created.id;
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
    out_of_stock?: boolean;
    item_type?: MenuItemType;
    prep_time_minutes?: number;
    description?: string;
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
  if (typeof payload.out_of_stock === 'boolean') {
    patch.out_of_stock = payload.out_of_stock;
    patch.is_available = !payload.out_of_stock;
  } else if (typeof payload.is_available === 'boolean') {
    patch.is_available = payload.is_available;
    patch.out_of_stock = !payload.is_available;
  }
  if (payload.item_type === 'ready_to_serve' || payload.item_type === 'made_to_order') {
    patch.item_type = payload.item_type;
    if (payload.item_type === 'ready_to_serve') {
      patch.prep_time_minutes = 0;
    } else if (payload.prep_time_minutes !== undefined && Number.isFinite(payload.prep_time_minutes)) {
      patch.prep_time_minutes = Math.max(1, Math.min(180, Math.round(payload.prep_time_minutes)));
    }
  } else if (payload.prep_time_minutes !== undefined && Number.isFinite(payload.prep_time_minutes)) {
    patch.prep_time_minutes = Math.max(0, Math.min(180, Math.round(payload.prep_time_minutes)));
  }
  if (typeof payload.description === 'string') {
    patch.description = clampString(payload.description, 0, 300, '');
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
      out_of_stock: !isAvailable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Orders & Line Items Subcollection ---

async function fetchOrderItemsMap(
  orderIds: string[],
  cache: Map<string, OrderItemDetail[]>,
  ownerUid?: string
): Promise<void> {
  const missingIds = orderIds.filter((id) => !cache.has(id));
  if (missingIds.length === 0) return;

  await Promise.all(
    missingIds.map(async (orderId) => {
      const itemsPath = `orders/${orderId}/items`;
      try {
        const itemsQuery = ownerUid
          ? query(
              collection(db, 'orders', orderId, 'items'),
              where('order_owner_id', '==', ownerUid),
              limit(50)
            )
          : query(collection(db, 'orders', orderId, 'items'), limit(50));
        const snap = await getDocs(itemsQuery);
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
          await fetchOrderItemsMap(orderIds, itemsCache, uid);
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
  const q = query(collection(db, 'orders'), limit(500));

  return onSnapshot(
    q,
    (snapshot) => {
      void (async () => {
        try {
          const orderIds = snapshot.docs.map((d) => d.id);
          await fetchOrderItemsMap(orderIds, itemsCache);
          const mapped = snapshot.docs
            .map((d) => mapOrderDoc(d.id, d.data(), itemsCache.get(d.id) ?? []))
            .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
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

async function verifyCartAgainstLiveMenu(items: Array<{ itemId: string; quantity: number }>): Promise<
  | {
      ok: true;
      verifiedLines: Array<{ item: MenuItem; quantity: number }>;
      totalAmount: number;
      itemCount: number;
      estimatedPrepMinutes: number;
      hasMadeToOrder: boolean;
    }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const merged = new Map<string, number>();
  for (const line of items) {
    const qty = Math.min(50, Math.max(1, Math.floor(line.quantity)));
    const nextQty = Math.min(50, (merged.get(line.itemId) ?? 0) + qty);
    merged.set(line.itemId, nextQty);
  }

  const normalized = Array.from(merged.entries()).slice(0, 50);
  if (normalized.length === 0) {
    throw new Error('empty_cart');
  }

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
    if (menuItem.is_active !== 1 || menuItem.is_available !== 1 || menuItem.out_of_stock) {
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

  const prepSummary = computeOrderPrepSummary(
    verifiedLines.map(({ item, quantity }) => ({
      item_type: item.item_type,
      prep_time_minutes: item.prep_time_minutes,
      name_en: item.name_en,
      quantity,
    }))
  );

  return {
    ok: true,
    verifiedLines,
    totalAmount,
    itemCount,
    estimatedPrepMinutes: prepSummary.estimatedPrepMinutes,
    hasMadeToOrder: prepSummary.hasMadeToOrder,
  };
}

// Create an unpaid (pending_payment) order on the authenticated server store.
// Order stays unconfirmed and out of the Firestore kitchen queue until Direct UPI or Canteen Staff confirms payment.
export async function placeOrderPendingPayment(params: {
  idToken: string;
  customerName: string;
  campusId?: string | null;
  notifyEmail?: string | null;
  orderType: 'online' | 'walk_in';
  paymentMethod: PaymentMethod;
  language: Language;
  items: Array<{ itemId: string; quantity: number }>;
}): Promise<
  | { ok: true; order: OrderRecord; delivery: OrderNotificationDelivery | null }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const verification = await verifyCartAgainstLiveMenu(params.items);
  if (!verification.ok) {
    return verification;
  }

  const orderNumber = generateOrderNumber();
  const safePaymentMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(params.paymentMethod)
    ? params.paymentMethod
    : 'upi';

  const response = await fetch('/api/pending-orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
      'Idempotency-Key': makeIdempotencyKey(`pend_${orderNumber}`),
    },
    body: JSON.stringify({
      orderNumber,
      orderType: params.orderType,
      customerName: params.customerName,
      campusId: (params.campusId || '').trim().toUpperCase(),
      notifyEmail: (params.notifyEmail || '').trim().toLowerCase(),
      paymentMethod: safePaymentMethod,
      language: params.language,
      items: verification.verifiedLines.map(({ item, quantity }) => ({
        item_id: item.id,
        name_en: item.name_en,
        name_hi: item.name_hi,
        image_path: sanitizeImagePath(item.image_path) || null,
        quantity,
        unit_price: item.price,
        item_type: item.item_type,
        prep_time_minutes: item.prep_time_minutes,
      })),
    }),
  });

  if (!response.ok) {
    const errBody = (await response.json().catch(() => ({}))) as {
      error?: string;
      unavailableItems?: Array<{ id: string; name_en: string; name_hi: string }>;
    };
    if (response.status === 409 && errBody.error === 'items_unavailable' && Array.isArray(errBody.unavailableItems)) {
      return { ok: false, unavailableItems: errBody.unavailableItems };
    }
    throw new Error(errBody.error || 'pending_order_create_failed');
  }

  const data = (await response.json()) as {
    ok: true;
    order: OrderRecord;
    delivery?: OrderNotificationDelivery | null;
  };
  return { ok: true, order: data.order, delivery: data.delivery ?? null };
}

export async function fetchMyPendingOrders(idToken: string | null): Promise<OrderRecord[]> {
  if (!idToken) return [];
  try {
    const response = await fetch('/api/pending-orders/mine', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { orders?: OrderRecord[] };
    return Array.isArray(data.orders) ? data.orders : [];
  } catch {
    return [];
  }
}

export async function fetchStaffPendingOrders(idToken: string | null): Promise<OrderRecord[]> {
  if (!idToken) return [];
  try {
    const response = await fetch('/api/pending-orders/staff', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { orders?: OrderRecord[] };
    return Array.isArray(data.orders) ? data.orders : [];
  } catch {
    return [];
  }
}

// Commit a confirmed (paid) order atomically to Firestore.
export async function placeOrderAtomic(params: {
  userId: string;
  orderNumber?: string;
  customerName: string;
  campusId?: string | null;
  notifyEmail?: string | null;
  orderType: 'online' | 'walk_in';
  paymentMethod: PaymentMethod;
  markPaidImmediately?: boolean;
  paymentRef?: string;
  items: Array<{ itemId: string; quantity: number }>;
}): Promise<
  | { ok: true; order: OrderRecord }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const verification = await verifyCartAgainstLiveMenu(params.items);
  if (!verification.ok) {
    return verification;
  }

  const { verifiedLines, totalAmount, itemCount, estimatedPrepMinutes, hasMadeToOrder } = verification;
  const orderDate = getTodayIsoDate();
  const orderNumber = params.orderNumber?.trim() || generateOrderNumber();
  const ownerId = params.orderType === 'walk_in' ? 'walk_in' : params.userId;
  const safeCustomerName = clampString(
    params.customerName || (params.orderType === 'walk_in' ? 'Walk-in' : 'Student'),
    1,
    80,
    params.orderType === 'walk_in' ? 'Walk-in' : 'Student'
  );
  const rawCampus = (params.campusId || '').trim().toUpperCase();
  const safeCampusId = CAMPUS_ID_RE.test(rawCampus) ? rawCampus : '';

  // For student online orders, fall back to the signed-in Firebase Auth email if notifyEmail was omitted.
  const isSelfOnline =
    params.orderType === 'online' && Boolean(auth.currentUser?.uid) && ownerId === auth.currentUser?.uid;
  const rawEmail = (params.notifyEmail || (isSelfOnline ? auth.currentUser?.email ?? '' : ''))
    .trim()
    .slice(0, 254);
  const safeNotifyEmail = EMAIL_RE.test(rawEmail) ? rawEmail : '';

  const safePaymentMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(params.paymentMethod)
    ? params.paymentMethod
    : 'upi';
  const finalPaymentRef =
    sanitizePaymentRef(params.paymentRef || '') || generatePaymentRef(safePaymentMethod);

  const baseItemsSummary = verifiedLines.map((l) => `${l.item.name_en} x${l.quantity}`).join('; ');
  const encodedSummary = encodePaymentMetaInSummary(
    baseItemsSummary,
    safePaymentMethod,
    finalPaymentRef
  );

  const orderRef = doc(collection(db, 'orders'));
  const batch = writeBatch(db);

  batch.set(orderRef, {
    order_number: orderNumber,
    user_id: ownerId,
    customer_name: safeCustomerName,
    campus_id: safeCampusId,
    notify_email: safeNotifyEmail,
    notify_whatsapp: '',
    order_type: params.orderType,
    status: 'received',
    payment_method: safePaymentMethod,
    payment_status: 'paid',
    payment_ref: finalPaymentRef,
    total_amount: Math.round(totalAmount * 100) / 100,
    order_date: orderDate,
    item_count: Math.min(250, itemCount),
    items_summary: encodedSummary,
    estimated_prep_minutes: estimatedPrepMinutes,
    has_made_to_order: hasMadeToOrder,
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
      item_type: line.item.item_type,
      prep_time_minutes: line.item.prep_time_minutes,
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
      item_type: line.item.item_type,
      prep_time_minutes: line.item.prep_time_minutes,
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
      order_type: params.orderType,
      status: 'received',
      payment_method: safePaymentMethod,
      payment_status: 'paid',
      payment_ref: finalPaymentRef,
      total_amount: Math.round(totalAmount * 100) / 100,
      order_date: orderDate,
      items_summary: baseItemsSummary,
      estimated_prep_minutes: estimatedPrepMinutes,
      has_made_to_order: hasMadeToOrder,
      created_at: nowIso,
      updated_at: nowIso,
      items: createdItems,
    },
  };
}

// Commit a confirmed Direct UPI paid order into Firestore and link the confirmed ID back to SQLite.
export async function commitConfirmedUpiOrder(params: {
  idToken: string;
  actorUid: string;
  pendingOrder: OrderRecord;
  paymentRef: string;
}): Promise<
  | { ok: true; order: OrderRecord }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const firestoreResult = await placeOrderAtomic({
    userId: params.actorUid,
    orderNumber: params.pendingOrder.order_number,
    customerName: params.pendingOrder.customer_name || 'Student',
    campusId: params.pendingOrder.campus_id,
    notifyEmail: params.pendingOrder.notify_email,
    orderType: 'online',
    paymentMethod: 'upi',
    markPaidImmediately: true,
    paymentRef: params.paymentRef,
    items: params.pendingOrder.items.map((line) => ({
      itemId: line.item_id,
      quantity: line.quantity,
    })),
  });

  if (!firestoreResult.ok) {
    return firestoreResult;
  }

  await fetch(`/api/pending-orders/${encodeURIComponent(params.pendingOrder.id)}/link-confirmed`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({ confirmedOrderId: firestoreResult.order.id }),
  }).catch(() => {});

  return firestoreResult;
}

// Staff confirms a pending counter payment:
// 1. Commits the paid order atomically to Firestore.
// 2. Marks the server pending_order confirmed + records verified counter transaction + sends email receipt.
export async function confirmPendingOrderPayment(params: {
  mode: 'staff';
  idToken: string;
  actorUid: string;
  order: OrderRecord;
  paymentMethod: PaymentMethod;
  paymentRef?: string;
  language: Language;
}): Promise<
  | {
      ok: true;
      order: OrderRecord;
      delivery: OrderNotificationDelivery | null;
    }
  | { ok: false; unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> }
> {
  const safeMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(params.paymentMethod)
    ? params.paymentMethod
    : 'cash_counter';
  const cleanedRef = sanitizePaymentRef(params.paymentRef || params.order.payment_ref || '');
  const finalRef = cleanedRef.length >= 4 ? cleanedRef : generatePaymentRef(safeMethod);

  const isOnlineStudent = params.order.order_type === 'online' && Boolean(params.order.user_id);
  const firestoreResult = await placeOrderAtomic({
    userId: isOnlineStudent ? String(params.order.user_id) : 'walk_in',
    orderNumber: params.order.order_number,
    customerName: params.order.customer_name || (isOnlineStudent ? 'Student' : 'Walk-in'),
    campusId: params.order.campus_id,
    notifyEmail: params.order.notify_email,
    orderType: isOnlineStudent ? 'online' : 'walk_in',
    paymentMethod: safeMethod,
    markPaidImmediately: true,
    paymentRef: finalRef,
    items: params.order.items.map((line) => ({
      itemId: line.item_id,
      quantity: line.quantity,
    })),
  });

  if (!firestoreResult.ok) {
    return firestoreResult;
  }

  let delivery: OrderNotificationDelivery | null = null;
  try {
    const response = await fetch(
      `/api/pending-orders/${encodeURIComponent(params.order.id)}/staff-confirm`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
          'Idempotency-Key': makeIdempotencyKey(`sc_${params.order.id}`),
        },
        body: JSON.stringify({
          paymentMethod: safeMethod,
          paymentRef: finalRef,
          confirmedOrderId: firestoreResult.order.id,
          language: params.language,
        }),
      }
    );
    if (response.ok) {
      const data = (await response.json().catch(() => ({}))) as {
        delivery?: OrderNotificationDelivery | null;
      };
      delivery = data.delivery ?? null;
    }
  } catch {
    // Non-fatal; order is already confirmed in Firestore.
  }

  return {
    ok: true,
    order: firestoreResult.order,
    delivery,
  };
}

export async function cancelPendingOrder(
  orderId: string,
  idToken: string,
  language: Language
): Promise<void> {
  const response = await fetch(`/api/pending-orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'Idempotency-Key': makeIdempotencyKey(`cp_${orderId}`),
    },
    body: JSON.stringify({ language }),
  });
  if (!response.ok) {
    throw new Error('cannot_cancel_pending_order');
  }
}

export async function confirmOrderPayment(
  orderId: string,
  params: {
    paymentMethod: PaymentMethod;
    paymentRef?: string;
  }
): Promise<{ paymentMethod: PaymentMethod; paymentRef: string }> {
  const safeMethod: PaymentMethod = VALID_PAYMENT_METHODS.has(params.paymentMethod)
    ? params.paymentMethod
    : 'cash_counter';
  const cleanedRef = sanitizePaymentRef(params.paymentRef || '');
  const finalRef = cleanedRef.length >= 4 ? cleanedRef : generatePaymentRef(safeMethod);

  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'received',
      payment_status: 'paid',
      payment_method: safeMethod,
      payment_ref: finalRef,
      updatedAt: serverTimestamp(),
    });
    return { paymentMethod: safeMethod, paymentRef: finalRef };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function getPaymentMethodText(method: PaymentMethod, language: Language): string {
  const isHindi = language === 'hi';
  switch (method) {
    case 'upi':
      return isHindi ? 'डायरेक्ट UPI (QR स्कैन)' : 'Direct UPI (GPay / PhonePe / Paytm)';
    case 'card':
      return isHindi ? 'डेबिट / क्रेडिट कार्ड' : 'Debit / Credit Card';
    case 'campus_wallet':
      return isHindi ? 'कैंपस वॉलेट' : 'Campus Wallet';
    case 'cash_counter':
      return isHindi ? 'काउंटर पर भुगतान (नकद)' : 'Pay at Counter (Cash)';
  }
}

export function formatOrderBillText(
  order: OrderRecord,
  language: Language,
  settledToLabel?: string
): string {
  const isHindi = language === 'hi';
  const isPendingPayment = order.status === 'pending_payment' || order.payment_status === 'pending';
  const methodLabel = getPaymentMethodText(order.payment_method, language);

  const statusLabel = (() => {
    switch (order.status) {
      case 'pending_payment':
        return isHindi ? 'भुगतान बाकी है (ऑर्डर कन्फर्म नहीं)' : 'Payment Pending (Order Not Confirmed)';
      case 'received':
        return isHindi ? 'ऑर्डर कन्फर्म (मिल गया)' : 'Order Confirmed (Received)';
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

  const headline = isPendingPayment
    ? isHindi
      ? `MEALO टोकन #${order.order_number} — भुगतान बाकी है (ऑर्डर अभी कन्फर्म नहीं)`
      : `MEALO Token #${order.order_number} — Payment Pending (Order Not Confirmed Yet)`
    : isHindi
      ? `MEALO डिजिटल बिल और टोकन #${order.order_number}`
      : `MEALO Digital Bill & Token #${order.order_number}`;

  const paymentLine = isPendingPayment
    ? isHindi
      ? `भुगतान स्थिति: बाकी है (${methodLabel})`
      : `Payment Status: Pending (${methodLabel})`
    : isHindi
      ? `भुगतान स्थिति: सफल (${methodLabel}${order.payment_ref ? ` · Ref: ${order.payment_ref}` : ''})`
      : `Payment Status: Verified & Paid (${methodLabel}${order.payment_ref ? ` · Ref: ${order.payment_ref}` : ''})`;

  const prepSummary = computeOrderPrepSummary(order.items);
  const effectivePrepMins =
    typeof order.estimated_prep_minutes === 'number'
      ? order.estimated_prep_minutes
      : prepSummary.estimatedPrepMinutes;
  const effectiveHasMade =
    typeof order.has_made_to_order === 'boolean'
      ? order.has_made_to_order
      : prepSummary.hasMadeToOrder;
  const prepLabel = formatOrderEstimatedPrep(effectivePrepMins, effectiveHasMade, language);

  return [
    headline,
    `${isHindi ? 'स्थिति' : 'Status'}: ${statusLabel}`,
    `${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}: ${order.id}`,
    `${isHindi ? 'अनुमानित तैयारी समय' : 'Estimated Preparation Time'}: ${prepLabel}`,
    order.campus_id ? `${isHindi ? 'कैंपस आईडी' : 'Campus ID'}: ${order.campus_id}` : '',
    order.customer_name ? `${isHindi ? 'ग्राहक' : 'Customer'}: ${order.customer_name}` : '',
    order.notify_email ? `${isHindi ? 'ईमेल' : 'Email'}: ${order.notify_email}` : '',
    settledToLabel ? `${isHindi ? 'प्राप्तकर्ता खाता' : 'Paid / Payable To'}: ${settledToLabel}` : '',
    paymentLine,
    '',
    itemLines,
    '',
    isPendingPayment
      ? `${isHindi ? 'देय राशि' : 'Total Due'}: ₹${order.total_amount}`
      : `${isHindi ? 'कुल भुगतान' : 'Total Paid'}: ₹${order.total_amount}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function triggerOrderNotification(params: {
  idToken: string | null;
  order: OrderRecord;
  event: OrderEmailEvent;
  language: Language;
  fallbackEmail?: string | null;
  fallbackCampusId?: string | null;
}): Promise<OrderNotificationDelivery | null> {
  const { idToken, order, event, language } = params;
  if (!idToken) return null;

  const recipientEmail = (order.notify_email || params.fallbackEmail || '').trim().toLowerCase();
  const campusId = (order.campus_id || params.fallbackCampusId || '').trim().toUpperCase();

  if (!recipientEmail) {
    return null;
  }

  const prepSummary = computeOrderPrepSummary(order.items);
  const estimatedPrepMinutes =
    typeof order.estimated_prep_minutes === 'number'
      ? order.estimated_prep_minutes
      : prepSummary.estimatedPrepMinutes;
  const hasMadeToOrder =
    typeof order.has_made_to_order === 'boolean'
      ? order.has_made_to_order
      : prepSummary.hasMadeToOrder;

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
        paymentMethod: order.payment_method,
        paymentStatus: order.payment_status,
        paymentRef: order.payment_ref || '',
        totalAmount: order.total_amount,
        orderDate: order.order_date || getTodayIsoDate(),
        estimatedPrepMinutes,
        hasMadeToOrder,
        language,
        items: order.items.map((line) => ({
          name: language === 'hi' ? line.name_hi : line.name_en,
          quantity: line.quantity,
          unitPrice: line.unit_price,
          itemType: line.item_type,
          prepTimeMinutes: line.prep_time_minutes,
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
    pending_payment: 0,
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
      if (status !== 'cancelled' && status !== 'pending_payment') {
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

async function fetchAdminAllPendingOrders(idToken?: string | null): Promise<OrderRecord[]> {
  if (!idToken) return [];
  try {
    const response = await fetch('/api/pending-orders/admin/all', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { orders?: OrderRecord[] };
    return Array.isArray(data.orders) ? data.orders : [];
  } catch {
    return [];
  }
}

function formatExportDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export async function fetchOrdersExportRows(
  users: AuthUser[],
  idToken?: string | null
): Promise<string[][]> {
  const emailByUid = new Map(users.map((u) => [u.uid, u.email]));
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'orders'), limit(500)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }

  const pendingServerOrders = await fetchAdminAllPendingOrders(idToken);

  const header = [
    'Order Number',
    'Order Date',
    'Created At',
    'Order Type',
    'Status',
    'Estimated Prep (min)',
    'Payment Method',
    'Payment Status',
    'Payment Ref',
    'Total (INR)',
    'Customer Name',
    'Campus ID',
    'Customer Email',
    'Items',
  ];

  interface ExportEntry {
    sortMs: number;
    row: string[];
  }

  const entries: ExportEntry[] = [];
  const confirmedIds = new Set<string>();
  const confirmedNumbers = new Set<string>();

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const orderNumber = String(data.order_number ?? docSnap.id);
    confirmedIds.add(docSnap.id);
    confirmedNumbers.add(orderNumber);

    const uid = typeof data.user_id === 'string' ? data.user_id : '';
    const directEmail = typeof data.notify_email === 'string' ? data.notify_email.trim() : '';
    const email = directEmail || (uid === 'walk_in' ? '' : (emailByUid.get(uid) ?? ''));
    const parsedMeta = parsePaymentMetaFromSummary(String(data.items_summary ?? ''));
    const estPrepLabel =
      typeof data.estimated_prep_minutes === 'number' && data.estimated_prep_minutes > 0
        ? String(Math.round(data.estimated_prep_minutes))
        : '0 (Instant)';
    const createdIso = timestampToIso(data.createdAt);
    const sortMs = Date.parse(createdIso);
    const orderDate =
      typeof data.order_date === 'string' && data.order_date.length === 10
        ? data.order_date
        : createdIso.slice(0, 10);

    entries.push({
      sortMs: Number.isNaN(sortMs) ? 0 : sortMs,
      row: [
        orderNumber,
        orderDate,
        formatExportDateTime(createdIso),
        String(data.order_type ?? 'online'),
        String(data.status ?? 'received'),
        estPrepLabel,
        String(data.payment_method ?? parsedMeta.paymentMethod ?? 'cash_counter'),
        String(data.payment_status ?? (data.status === 'pending_payment' ? 'pending' : 'paid')),
        String(data.payment_ref ?? parsedMeta.paymentRef ?? ''),
        String(data.total_amount ?? 0),
        String(data.customer_name ?? 'Walk-in'),
        typeof data.campus_id === 'string' ? data.campus_id : '',
        email,
        parsedMeta.cleanSummary,
      ],
    });
  }

  for (const order of pendingServerOrders) {
    if (
      confirmedNumbers.has(order.order_number) ||
      (order.confirmed_order_id && confirmedIds.has(order.confirmed_order_id))
    ) {
      continue;
    }
    const uid = order.user_id ?? '';
    const email = (order.notify_email || '').trim() || (uid ? (emailByUid.get(uid) ?? '') : '');
    const estPrepLabel =
      typeof order.estimated_prep_minutes === 'number' && order.estimated_prep_minutes > 0
        ? String(Math.round(order.estimated_prep_minutes))
        : '0 (Instant)';
    const sortMs = Date.parse(order.created_at);
    const itemsText =
      order.items_summary ||
      order.items.map((line) => `${line.name_en} x${line.quantity}`).join('; ');

    entries.push({
      sortMs: Number.isNaN(sortMs) ? 0 : sortMs,
      row: [
        order.order_number,
        order.order_date || order.created_at.slice(0, 10),
        formatExportDateTime(order.created_at),
        order.order_type,
        order.status,
        estPrepLabel,
        order.payment_method,
        order.payment_status,
        order.payment_ref || '',
        String(order.total_amount ?? 0),
        order.customer_name || (order.order_type === 'walk_in' ? 'Walk-in' : 'Student'),
        order.campus_id || '',
        email,
        itemsText,
      ],
    });
  }

  entries.sort((a, b) => b.sortMs - a.sortMs);
  return [header, ...entries.map((entry) => entry.row)];
}

export async function exportOrdersCsvString(
  users: AuthUser[],
  idToken?: string | null
): Promise<string> {
  const rows = await fetchOrdersExportRows(users, idToken);
  return `\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}`;
}

export function subscribeAllWasteRecords(
  onData: (records: WasteRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = 'waste_records';
  const q = query(collection(db, 'waste_records'), limit(300));
  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = snapshot.docs
        .map((d) => mapWasteDoc(d.id, d.data()))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onData(mapped);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function buildCombinedWasteExportRows(
  idToken: string | null
): Promise<Array<Array<string | number>>> {
  const [{ records: serverRecords }, firestoreSnap] = await Promise.all([
    idToken
      ? fetchAdminWasteRecords(idToken, { period: 'all' }).catch(() => ({ records: [] }))
      : Promise.resolve({ records: [] }),
    getDocs(query(collection(db, 'waste_records'), limit(500))).catch(() => null),
  ]);

  const header = [
    'Record ID',
    'Source',
    'Date',
    'Canteen / Dish',
    'Category / Reason',
    'Quantity',
    'Unit',
    'Location / Logged By',
    'Status',
    'Collector',
    'Pickup Date',
    'Scheduled Time',
    'Collected Qty',
    'Remarks / Verified By',
  ];

  const rows: Array<{ sortMs: number; cells: Array<string | number> }> = [];

  for (const rec of serverRecords) {
    const sortMs = Date.parse(rec.updated_at || rec.created_at || rec.record_date) || 0;
    rows.push({
      sortMs,
      cells: [
        rec.request_code || rec.id,
        'Pickup Request',
        rec.record_date,
        rec.canteen_name,
        rec.waste_type,
        rec.quantity,
        rec.unit,
        rec.pickup_location,
        rec.status,
        rec.collector_name || '',
        rec.pickup_date || '',
        rec.scheduled_time || '',
        rec.collected_quantity ?? '',
        [
          rec.collector_remarks || rec.description || '',
          rec.verified_by ? `Verified: ${rec.verified_by}` : '',
        ]
          .filter(Boolean)
          .join(' | '),
      ],
    });
  }

  if (firestoreSnap) {
    for (const docSnap of firestoreSnap.docs) {
      const data = docSnap.data();
      const createdIso = timestampToIso(data.createdAt);
      const sortMs = Date.parse(createdIso) || 0;
      rows.push({
        sortMs,
        cells: [
          docSnap.id,
          'Kitchen Daily Log',
          String(data.waste_date ?? createdIso.slice(0, 10)),
          String(data.name_en ?? ''),
          String(data.reason ?? 'other'),
          Number(data.quantity ?? 0),
          'portions',
          String(data.logged_by_name ?? 'Kitchen Staff'),
          'logged',
          '',
          '',
          formatExportDateTime(createdIso),
          '',
          String(data.name_hi ?? ''),
        ],
      });
    }
  }

  rows.sort((a, b) => b.sortMs - a.sortMs);
  return [header, ...rows.map((r) => r.cells)];
}

export async function exportWasteCsvString(): Promise<string> {
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'waste_records'), limit(500)));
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

  const sortedDocs = [...snap.docs].sort(
    (a, b) => Date.parse(timestampToIso(b.data().createdAt)) - Date.parse(timestampToIso(a.data().createdAt))
  );

  const lines = [header.map(csvEscape).join(',')];

  for (const docSnap of sortedDocs) {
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
        formatExportDateTime(timestampToIso(data.createdAt)),
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

// --- Student Help Desk Tickets ---

const ORDER_NUMBER_SAFE_RE = /^[A-Z0-9-]{2,24}$/;
const DOC_ID_SAFE_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_TICKET_CATEGORIES = new Set<SupportTicketCategory>([
  'payment_upi',
  'order_issue',
  'food_quality',
  'account',
  'other',
]);
const VALID_TICKET_STATUSES = new Set<SupportTicketStatus>(['open', 'in_progress', 'resolved']);

function generateTicketNumber(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(Math.floor(10 + Math.random() * 90));
  return `HD-${timePart}${randPart}`;
}

function mapSupportTicketDoc(docId: string, data: DocumentData): SupportTicketRecord {
  const rawCategory = String(data.category ?? 'other') as SupportTicketCategory;
  const rawStatus = String(data.status ?? 'open') as SupportTicketStatus;
  return {
    id: docId,
    ticket_number:
      typeof data.ticket_number === 'string' && data.ticket_number.length > 0
        ? data.ticket_number
        : `HD-${docId.slice(0, 5).toUpperCase()}`,
    user_id: String(data.user_id ?? ''),
    student_name: String(data.student_name ?? 'Student'),
    campus_id: typeof data.campus_id === 'string' && data.campus_id.length > 0 ? data.campus_id : null,
    category: VALID_TICKET_CATEGORIES.has(rawCategory) ? rawCategory : 'other',
    order_number:
      typeof data.order_number === 'string' && data.order_number.length > 0
        ? data.order_number
        : null,
    subject: String(data.subject ?? ''),
    message: String(data.message ?? ''),
    status: VALID_TICKET_STATUSES.has(rawStatus) ? rawStatus : 'open',
    staff_reply:
      typeof data.staff_reply === 'string' && data.staff_reply.length > 0 ? data.staff_reply : null,
    replied_by:
      typeof data.replied_by === 'string' && data.replied_by.length > 0 ? data.replied_by : null,
    created_at: timestampToIso(data.createdAt),
    updated_at: timestampToIso(data.updatedAt),
  };
}

export function subscribeStudentTickets(
  uid: string,
  onData: (tickets: SupportTicketRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'support_tickets';
  const q = query(collection(db, 'support_tickets'), where('user_id', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = snapshot.docs
        .map((d) => mapSupportTicketDoc(d.id, d.data()))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onData(mapped);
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

export function subscribeAllSupportTickets(
  onData: (tickets: SupportTicketRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'support_tickets';
  const q = query(collection(db, 'support_tickets'), limit(200));

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = snapshot.docs
        .map((d) => mapSupportTicketDoc(d.id, d.data()))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onData(mapped);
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

export async function createSupportTicket(params: {
  userId: string;
  studentName: string;
  campusId?: string | null;
  category: SupportTicketCategory;
  orderNumber?: string | null;
  subject: string;
  message: string;
}): Promise<string> {
  const path = 'support_tickets';
  const safeSubject = params.subject.trim().slice(0, 120);
  const safeMessage = params.message.trim().slice(0, 1000);
  if (safeSubject.length < 3) {
    throw new Error('invalid_ticket_subject');
  }
  if (safeMessage.length < 10) {
    throw new Error('invalid_ticket_message');
  }

  const rawCampus = (params.campusId || '').trim().toUpperCase();
  const safeCampusId = CAMPUS_ID_RE.test(rawCampus) ? rawCampus : '';
  const rawOrderNum = (params.orderNumber || '').trim().toUpperCase().replace(/^#/, '');
  const safeOrderNumber = ORDER_NUMBER_SAFE_RE.test(rawOrderNum) ? rawOrderNum : '';
  const safeCategory: SupportTicketCategory = VALID_TICKET_CATEGORIES.has(params.category)
    ? params.category
    : 'other';
  const ticketNumber = generateTicketNumber();

  const payload = {
    ticket_number: ticketNumber,
    user_id: params.userId,
    student_name: clampString(params.studentName, 1, 80, 'Student'),
    campus_id: safeCampusId,
    category: safeCategory,
    order_number: safeOrderNumber,
    subject: safeSubject,
    message: safeMessage,
    status: 'open' as SupportTicketStatus,
    staff_reply: '',
    replied_by: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await addDoc(collection(db, 'support_tickets'), payload);
    return ticketNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resolveOwnSupportTicket(ticketId: string): Promise<void> {
  const path = `support_tickets/${ticketId}`;
  try {
    await updateDoc(doc(db, 'support_tickets', ticketId), {
      status: 'resolved',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSupportTicketResponse(
  ticketId: string,
  params: {
    status: SupportTicketStatus;
    staffReply: string;
    repliedBy: string;
  }
): Promise<void> {
  const path = `support_tickets/${ticketId}`;
  const safeStatus: SupportTicketStatus = VALID_TICKET_STATUSES.has(params.status)
    ? params.status
    : 'in_progress';
  const safeReply = params.staffReply.trim().slice(0, 1000);
  const safeReplier = safeReply ? clampString(params.repliedBy, 1, 80, 'Canteen Team') : '';

  try {
    await updateDoc(doc(db, 'support_tickets', ticketId), {
      status: safeStatus,
      staff_reply: safeReply,
      replied_by: safeReplier,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Student Reviews ---

function mapReviewDoc(docId: string, data: DocumentData): ReviewRecord {
  const rawRating = Math.round(Number(data.rating ?? 5));
  return {
    id: docId,
    user_id: String(data.user_id ?? ''),
    student_name: String(data.student_name ?? 'Student'),
    dish_id: typeof data.dish_id === 'string' && data.dish_id.length > 0 ? data.dish_id : null,
    dish_name_en:
      typeof data.dish_name_en === 'string' && data.dish_name_en.length > 0 ? data.dish_name_en : null,
    dish_name_hi:
      typeof data.dish_name_hi === 'string' && data.dish_name_hi.length > 0 ? data.dish_name_hi : null,
    order_number:
      typeof data.order_number === 'string' && data.order_number.length > 0
        ? data.order_number
        : null,
    rating: Math.max(1, Math.min(5, Number.isFinite(rawRating) ? rawRating : 5)),
    comment: String(data.comment ?? ''),
    is_published: data.is_published !== false,
    staff_reply:
      typeof data.staff_reply === 'string' && data.staff_reply.length > 0 ? data.staff_reply : null,
    replied_by:
      typeof data.replied_by === 'string' && data.replied_by.length > 0 ? data.replied_by : null,
    created_at: timestampToIso(data.createdAt),
    updated_at: timestampToIso(data.updatedAt),
  };
}

export function subscribePublishedReviews(
  onData: (reviews: ReviewRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'reviews';
  const q = query(collection(db, 'reviews'), where('is_published', '==', true), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = snapshot.docs
        .map((d) => mapReviewDoc(d.id, d.data()))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onData(mapped);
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

export function subscribeAllReviewsAdmin(
  onData: (reviews: ReviewRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'reviews';
  const q = query(collection(db, 'reviews'), limit(200));

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped = snapshot.docs
        .map((d) => mapReviewDoc(d.id, d.data()))
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onData(mapped);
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

export async function createStudentReview(params: {
  userId: string;
  studentName: string;
  dish?: MenuItem | null;
  orderNumber?: string | null;
  rating: number;
  comment: string;
}): Promise<void> {
  const path = 'reviews';
  const safeRating = Math.max(1, Math.min(5, Math.round(Number(params.rating))));
  const safeComment = params.comment.trim().slice(0, 600);
  if (safeComment.length < 5) {
    throw new Error('invalid_review_comment');
  }

  const rawDishId = params.dish?.id?.trim() ?? '';
  const safeDishId = DOC_ID_SAFE_RE.test(rawDishId) ? rawDishId : '';
  const rawOrderNum = (params.orderNumber || '').trim().toUpperCase().replace(/^#/, '');
  const safeOrderNumber = ORDER_NUMBER_SAFE_RE.test(rawOrderNum) ? rawOrderNum : '';

  const payload = {
    user_id: params.userId,
    student_name: clampString(params.studentName, 1, 80, 'Student'),
    dish_id: safeDishId,
    dish_name_en: safeDishId ? clampString(params.dish?.name_en ?? '', 0, 100) : '',
    dish_name_hi: safeDishId ? clampString(params.dish?.name_hi ?? '', 0, 100) : '',
    order_number: safeOrderNumber,
    rating: safeRating,
    comment: safeComment,
    is_published: true,
    staff_reply: '',
    replied_by: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await addDoc(collection(db, 'reviews'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteStudentReview(reviewId: string): Promise<void> {
  const path = `reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function replyToStudentReview(
  reviewId: string,
  params: {
    staffReply: string;
    repliedBy: string;
    isPublished?: boolean;
  }
): Promise<void> {
  const path = `reviews/${reviewId}`;
  const safeReply = params.staffReply.trim().slice(0, 600);
  const safeReplier = safeReply ? clampString(params.repliedBy, 1, 80, 'Canteen Team') : '';
  const patch: Record<string, unknown> = {
    staff_reply: safeReply,
    replied_by: safeReplier,
    updatedAt: serverTimestamp(),
  };
  if (typeof params.isPublished === 'boolean') {
    patch.is_published = params.isPublished;
  }

  try {
    await updateDoc(doc(db, 'reviews', reviewId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
