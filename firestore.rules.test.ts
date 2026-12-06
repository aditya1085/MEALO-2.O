// Payload-First Security Test Suite (Phase 0) verifying MEALO's Dirty Dozen adversarial payloads
// and client-side defensive payload constraints against firebase-blueprint.json invariants.

import assert from 'node:assert/strict';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const CAMPUS_ID_RE = /^(|[A-Z0-9_-]{4,32})$/;
const WHATSAPP_RE = /^(|\+[1-9]\d{7,14})$/;
const IMAGE_PATH_RE = /^(|\/images\/menu\/[a-zA-Z0-9._-]+\.webp)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const BOOTSTRAP_ADMIN_EMAIL = 'adityatripathi240815@acropolis.in';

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
  const keys = Object.keys(payload);
  if (!required.every((k) => keys.includes(k)) || keys.length !== required.length) {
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
  if (payload.role !== 'student' && !(payload.role === 'admin' && isBootstrapAdmin(auth))) {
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
    typeof payload.order_date !== 'string' ||
    !DATE_RE.test(payload.order_date) ||
    payload.status !== 'received'
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    payload.order_type === 'online' &&
    payload.user_id === auth.uid &&
    (payload.notify_email === auth.email || payload.notify_email === '')
  ) {
    return 'ALLOW';
  }
  if (
    (callerRole === 'staff' || callerRole === 'admin') &&
    payload.order_type === 'walk_in' &&
    payload.user_id === 'walk_in'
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
        status: 'received',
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

  // 5. Order identity spoofing (student sets another user's uid)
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
        notify_whatsapp: '',
        order_type: 'online',
        status: 'received',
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

  // 6. Spoofed notify_email on online student order rejected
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
        notify_whatsapp: '',
        order_type: 'online',
        status: 'received',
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

  // 7. Resource poisoning (1500-char ID)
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
        notify_whatsapp: '',
        order_type: 'online',
        status: 'received',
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

  // 8. Image path sanitization invariant
  assert.equal(IMAGE_PATH_RE.test('/images/menu/masala-dosa.webp'), true);
  assert.equal(IMAGE_PATH_RE.test('https://evil.example/hotlink.jpg'), false);
}

