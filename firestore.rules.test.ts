// Payload-First Security Test Suite (Phase 0) verifying MEALO's Dirty Dozen adversarial payloads
// and client-side defensive payload constraints against firebase-blueprint.json invariants.

import assert from 'node:assert/strict';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const CAMPUS_ID_RE = /^(|[A-Z0-9_-]{4,32})$/;
const WHATSAPP_RE = /^(|\+[1-9]\d{7,14})$/;
const REQUIRED_WHATSAPP_RE = /^\+[1-9]\d{7,14}$/;
const IMAGE_PATH_RE = /^(|\/images\/menu\/[a-zA-Z0-9._-]+\.webp)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAYMENT_REF_RE = /^[A-Za-z0-9_\- ]*$/;

const BOOTSTRAP_ADMIN_EMAIL = 'adityatripathi240815@acropolis.in';
const VALID_PAYMENT_METHODS = new Set(['upi', 'card', 'campus_wallet', 'cash_counter']);
const ONLINE_SELF_CONFIRM_METHODS = new Set(['upi', 'card', 'campus_wallet']);

interface AuthToken {
  uid: string;
  email: string;
  email_verified: boolean;
}

function isBootstrapAdmin(auth: AuthToken | null): boolean {
  return Boolean(auth && auth.email_verified && auth.email === BOOTSTRAP_ADMIN_EMAIL);
}

function simulateUserCreate(
  auth: AuthToken | null,
  docId: string,
  payload: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified || auth.uid !== docId || !VALID_ID_RE.test(docId)) {
    return 'PERMISSION_DENIED';
  }
  const required = [
    'uid',
    'name',
    'campus_id',
    'whatsapp_number',
    'email',
    'role',
    'preferred_language',
    'email_verified',
    'createdAt',
    'updatedAt',
  ];
  const allowed = new Set([
    ...required,
    'staff_verified',
    'verification_status',
    'verified_by',
    'verified_at',
  ]);
  const keys = Object.keys(payload);
  if (!required.every((k) => keys.includes(k)) || keys.some((k) => !allowed.has(k))) {
    return 'PERMISSION_DENIED';
  }
  if (payload.uid !== auth.uid || payload.email !== auth.email || payload.email_verified !== true) {
    return 'PERMISSION_DENIED';
  }
  if (typeof payload.campus_id !== 'string' || !CAMPUS_ID_RE.test(payload.campus_id)) {
    return 'PERMISSION_DENIED';
  }
  if (typeof payload.whatsapp_number !== 'string' || !WHATSAPP_RE.test(payload.whatsapp_number)) {
    return 'PERMISSION_DENIED';
  }
  if (payload.role === 'staff') {
    if (
      payload.campus_id.length < 4 ||
      payload.staff_verified !== false ||
      payload.verification_status !== 'pending'
    ) {
      return 'PERMISSION_DENIED';
    }
    return 'ALLOW';
  }
  if (payload.staff_verified === true) {
    return 'PERMISSION_DENIED';
  }
  if (
    payload.role !== 'student' &&
    payload.role !== 'waste_collector' &&
    !(payload.role === 'admin' && isBootstrapAdmin(auth))
  ) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function simulateOrderCreate(
  auth: AuthToken | null,
  orderId: string,
  payload: Record<string, unknown>,
  callerRole: 'student' | 'staff' | 'admin'
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified || !VALID_ID_RE.test(orderId) || orderId.length > 128) {
    return 'PERMISSION_DENIED';
  }
  const required = [
    'order_number',
    'user_id',
    'customer_name',
    'campus_id',
    'notify_email',
    'notify_whatsapp',
    'order_type',
    'status',
    'payment_method',
    'payment_status',
    'payment_ref',
    'total_amount',
    'order_date',
    'item_count',
    'items_summary',
    'createdAt',
    'updatedAt',
  ];
  const keys = Object.keys(payload);
  if (!required.every((k) => keys.includes(k)) || keys.length !== required.length) {
    return 'PERMISSION_DENIED';
  }
  if (
    typeof payload.customer_name !== 'string' ||
    payload.customer_name.length < 1 ||
    payload.customer_name.length > 80 ||
    typeof payload.campus_id !== 'string' ||
    !CAMPUS_ID_RE.test(payload.campus_id) ||
    typeof payload.notify_email !== 'string' ||
    payload.notify_email.length > 254 ||
    typeof payload.notify_whatsapp !== 'string' ||
    !WHATSAPP_RE.test(payload.notify_whatsapp) ||
    typeof payload.payment_method !== 'string' ||
    !VALID_PAYMENT_METHODS.has(payload.payment_method) ||
    (payload.payment_status !== 'pending' && payload.payment_status !== 'paid') ||
    typeof payload.payment_ref !== 'string' ||
    payload.payment_ref.length > 64 ||
    !PAYMENT_REF_RE.test(payload.payment_ref) ||
    typeof payload.order_date !== 'string' ||
    !DATE_RE.test(payload.order_date)
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    payload.order_type === 'online' &&
    payload.user_id === auth.uid &&
    (payload.notify_email === auth.email || payload.notify_email === '') &&
    REQUIRED_WHATSAPP_RE.test(payload.notify_whatsapp) &&
    payload.status === 'pending_payment' &&
    payload.payment_status === 'pending' &&
    payload.payment_ref === ''
  ) {
    return 'ALLOW';
  }
  if (
    callerRole === 'staff' &&
    payload.order_type === 'walk_in' &&
    payload.user_id === 'walk_in' &&
    ((payload.status === 'received' &&
      payload.payment_status === 'paid' &&
      payload.payment_ref.length >= 4) ||
      (payload.status === 'pending_payment' &&
        payload.payment_status === 'pending' &&
        payload.payment_ref === ''))
  ) {
    return 'ALLOW';
  }
  return 'PERMISSION_DENIED';
}

function simulateOrderPaymentConfirm(
  auth: AuthToken | null,
  callerRole: 'student' | 'staff' | 'admin',
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified) return 'PERMISSION_DENIED';
  if (existing.status !== 'pending_payment') return 'PERMISSION_DENIED';
  if (
    incoming.status !== 'received' ||
    incoming.payment_status !== 'paid' ||
    typeof incoming.payment_ref !== 'string' ||
    incoming.payment_ref.length < 4 ||
    incoming.payment_ref.length > 64 ||
    typeof incoming.payment_method !== 'string' ||
    !VALID_PAYMENT_METHODS.has(incoming.payment_method)
  ) {
    return 'PERMISSION_DENIED';
  }
  if (callerRole === 'staff') {
    return 'ALLOW';
  }
  if (
    existing.user_id === auth.uid &&
    existing.payment_status === 'pending' &&
    ONLINE_SELF_CONFIRM_METHODS.has(incoming.payment_method)
  ) {
    return 'ALLOW';
  }
  return 'PERMISSION_DENIED';
}

export function runDirtyDozenAssertions(): void {
  const studentAuth: AuthToken = {
    uid: 'student_1',
    email: 'student1@college.edu',
    email_verified: true,
  };
  const unverifiedAdminSpoof: AuthToken = {
    uid: 'spoof_uid',
    email: BOOTSTRAP_ADMIN_EMAIL,
    email_verified: false,
  };

  // 1. Privilege escalation on signup
  assert.equal(
    simulateUserCreate(studentAuth, 'student_1', {
      uid: 'student_1',
      name: 'Mallory',
      campus_id: '2024CS999',
      whatsapp_number: '+919876543210',
      email: 'student1@college.edu',
      role: 'admin',
      preferred_language: 'en',
      email_verified: true,
      createdAt: 'SERVER',
      updatedAt: 'SERVER',
    }),
    'PERMISSION_DENIED'
  );

  // 2. Unverified admin email spoof
  assert.equal(
    simulateUserCreate(unverifiedAdminSpoof, 'spoof_uid', {
      uid: 'spoof_uid',
      name: 'Spoofer',
      campus_id: 'ADM-999',
      whatsapp_number: '+919876543210',
      email: BOOTSTRAP_ADMIN_EMAIL,
      role: 'admin',
      preferred_language: 'en',
      email_verified: true,
      createdAt: 'SERVER',
      updatedAt: 'SERVER',
    }),
    'PERMISSION_DENIED'
  );

  // 3. Invalid WhatsApp number format rejected
  assert.equal(
    simulateUserCreate(studentAuth, 'student_1', {
      uid: 'student_1',
      name: 'Student One',
      campus_id: '2024CS101',
      whatsapp_number: 'not-a-phone',
      email: 'student1@college.edu',
      role: 'student',
      preferred_language: 'en',
      email_verified: true,
      createdAt: 'SERVER',
      updatedAt: 'SERVER',
    }),
    'PERMISSION_DENIED'
  );

  // 4. Shadow / ghost field injection on order
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'order_1',
      {
        order_number: 'M-1001',
        user_id: 'student_1',
        customer_name: 'Student One',
        campus_id: '2024CS101',
        notify_email: 'student1@college.edu',
        notify_whatsapp: '+919876543210',
        order_type: 'online',
        status: 'pending_payment',
        payment_method: 'upi',
        payment_status: 'pending',
        payment_ref: '',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
        discountOverride: 100,
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 5. Missing compulsory WhatsApp number on student order rejected
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'order_no_wa',
      {
        order_number: 'M-1001A',
        user_id: 'student_1',
        customer_name: 'Student One',
        campus_id: '2024CS101',
        notify_email: 'student1@college.edu',
        notify_whatsapp: '',
        order_type: 'online',
        status: 'pending_payment',
        payment_method: 'upi',
        payment_status: 'pending',
        payment_ref: '',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 6. Payment bypass on student order creation rejected (cannot create directly as received/paid)
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'order_bypass',
      {
        order_number: 'M-1001B',
        user_id: 'student_1',
        customer_name: 'Student One',
        campus_id: '2024CS101',
        notify_email: 'student1@college.edu',
        notify_whatsapp: '+919876543210',
        order_type: 'online',
        status: 'received',
        payment_method: 'upi',
        payment_status: 'paid',
        payment_ref: 'FAKE1234',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 7. Student cannot self-confirm cash_counter payment
  assert.equal(
    simulateOrderPaymentConfirm(
      studentAuth,
      'student',
      {
        user_id: 'student_1',
        status: 'pending_payment',
        payment_status: 'pending',
        payment_method: 'cash_counter',
      },
      {
        status: 'received',
        payment_status: 'paid',
        payment_method: 'cash_counter',
        payment_ref: 'CASH-1234',
      }
    ),
    'PERMISSION_DENIED'
  );

  // 8. Student CAN confirm online UPI payment with valid ref
  assert.equal(
    simulateOrderPaymentConfirm(
      studentAuth,
      'student',
      {
        user_id: 'student_1',
        status: 'pending_payment',
        payment_status: 'pending',
        payment_method: 'upi',
      },
      {
        status: 'received',
        payment_status: 'paid',
        payment_method: 'upi',
        payment_ref: 'UTR987654321',
      }
    ),
    'ALLOW'
  );

  // 9. Order identity spoofing (student sets another user's uid)
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'order_2',
      {
        order_number: 'M-1002',
        user_id: 'student_2',
        customer_name: 'Victim',
        campus_id: '2024CS102',
        notify_email: 'student1@college.edu',
        notify_whatsapp: '+919876543210',
        order_type: 'online',
        status: 'pending_payment',
        payment_method: 'upi',
        payment_status: 'pending',
        payment_ref: '',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 10. Spoofed notify_email on online student order rejected
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'order_2b',
      {
        order_number: 'M-1002B',
        user_id: 'student_1',
        customer_name: 'Student One',
        campus_id: '2024CS101',
        notify_email: 'victim@college.edu',
        notify_whatsapp: '+919876543210',
        order_type: 'online',
        status: 'pending_payment',
        payment_method: 'upi',
        payment_status: 'pending',
        payment_ref: '',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 11. Resource poisoning (1500-char ID)
  assert.equal(
    simulateOrderCreate(
      studentAuth,
      'x'.repeat(1500),
      {
        order_number: 'M-1003',
        user_id: 'student_1',
        customer_name: 'Student One',
        campus_id: '2024CS101',
        notify_email: 'student1@college.edu',
        notify_whatsapp: '+919876543210',
        order_type: 'online',
        status: 'pending_payment',
        payment_method: 'upi',
        payment_status: 'pending',
        payment_ref: '',
        total_amount: 60,
        order_date: '2026-12-06',
        item_count: 1,
        items_summary: 'Masala Dosa x1',
        createdAt: 'SERVER',
        updatedAt: 'SERVER',
      },
      'student'
    ),
    'PERMISSION_DENIED'
  );

  // 12. Image path sanitization invariant
  assert.equal(IMAGE_PATH_RE.test('/images/menu/masala-dosa.webp'), true);
  assert.equal(IMAGE_PATH_RE.test('https://evil.example/hotlink.jpg'), false);
}
