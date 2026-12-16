// Authenticated API endpoint sending MEALO digital bills and order status alerts via Email.

import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import {
  buildTrackOrderUrl,
  isMailerConfigured,
  sendOrderNotificationEmail,
  type OrderEmailEvent,
} from '../mailer.ts';
import {
  fetchCallerFirestoreRole,
  getMerchantSettlementAccount,
  type OrderPaymentMethod,
} from '../paymentStore.ts';
import {
  claimOrderEmailDispatch,
  listOrderEmailDispatches,
  releaseOrderEmailDispatch,
} from '../wasteStore.ts';

const VALID_EVENTS = new Set<OrderEmailEvent>([
  'payment_pending',
  'received',
  'preparing',
  'ready',
  'collected',
  'cancelled',
]);
const VALID_PAYMENT_METHODS = new Set<OrderPaymentMethod>([
  'upi',
  'card',
  'campus_wallet',
  'cash_counter',
]);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ORDER_NUMBER_RE = /^[A-Z0-9-]{2,24}$/;
const CAMPUS_ID_RE = /^(|[A-Z0-9_-]{4,32})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_REF_RE = /^[A-Za-z0-9_\- ]{0,64}$/;

interface ValidatedItem {
  name: string;
  quantity: number;
  unitPrice: number;
  itemType?: 'ready_to_serve' | 'made_to_order';
  prepTimeMinutes?: number;
}

export const notificationRouter = Router();

notificationRouter.post(
  '/order',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }

    const event = typeof body.event === 'string' ? (body.event as OrderEmailEvent) : null;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const orderType = body.orderType === 'walk_in' ? 'walk_in' : 'online';
    const customerName = typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 80) : '';
    const campusId = typeof body.campusId === 'string' ? body.campusId.trim().toUpperCase() : '';
    const recipientEmail =
      typeof body.recipientEmail === 'string' ? body.recipientEmail.trim().toLowerCase().slice(0, 254) : '';
    const rawPaymentMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : 'upi';
    const paymentMethod: OrderPaymentMethod = VALID_PAYMENT_METHODS.has(rawPaymentMethod as OrderPaymentMethod)
      ? (rawPaymentMethod as OrderPaymentMethod)
      : 'upi';
    const paymentStatus: 'pending' | 'paid' = body.paymentStatus === 'paid' ? 'paid' : 'pending';
    const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim().slice(0, 64) : '';
    const totalAmount = Number(body.totalAmount);
    const orderDate = typeof body.orderDate === 'string' ? body.orderDate.trim().slice(0, 32) : '';
    const language = body.language === 'hi' ? 'hi' : 'en';

    if (
      !event ||
      !VALID_EVENTS.has(event) ||
      !SAFE_ID_RE.test(orderId) ||
      !ORDER_NUMBER_RE.test(orderNumber) ||
      customerName.length < 1 ||
      !CAMPUS_ID_RE.test(campusId) ||
      !PAYMENT_REF_RE.test(paymentRef) ||
      !Number.isFinite(totalAmount) ||
      totalAmount < 0 ||
      totalAmount > 500000
    ) {
      res.status(400).json({ error: 'invalid_order_notification_fields' });
      return;
    }

    if (recipientEmail && !EMAIL_RE.test(recipientEmail)) {
      res.status(400).json({ error: 'invalid_recipient_email' });
      return;
    }

    const caller = req.firebaseUser!;
    const callerRole = await fetchCallerFirestoreRole(req);
    if (callerRole === 'waste_collector') {
      res.status(403).json({ error: 'forbidden_for_collector' });
      return;
    }
    if (
      (event === 'preparing' || event === 'ready' || event === 'collected') &&
      callerRole !== 'staff' &&
      callerRole !== 'admin'
    ) {
      res.status(403).json({ error: 'staff_or_admin_only' });
      return;
    }
    const callerEmail = (caller.email || '').trim().toLowerCase();
    if (recipientEmail && recipientEmail !== callerEmail) {
      if (callerRole !== 'staff' && callerRole !== 'admin') {
        res.status(403).json({ error: 'forbidden_recipient' });
        return;
      }
    }

    const estimatedPrepMinutes =
      typeof body.estimatedPrepMinutes === 'number' && Number.isFinite(body.estimatedPrepMinutes)
        ? Math.max(0, Math.min(240, Math.round(body.estimatedPrepMinutes)))
        : 0;
    const hasMadeToOrder = body.hasMadeToOrder === true || estimatedPrepMinutes > 0;

    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const items: ValidatedItem[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const itemObj = raw as Record<string, unknown>;
      const name = typeof itemObj.name === 'string' ? itemObj.name.trim().slice(0, 100) : '';
      const quantity = Math.floor(Number(itemObj.quantity));
      const unitPrice = Number(itemObj.unitPrice);
      const itemType =
        itemObj.itemType === 'made_to_order' || itemObj.itemType === 'ready_to_serve'
          ? itemObj.itemType
          : undefined;
      const prepTimeMinutes =
        typeof itemObj.prepTimeMinutes === 'number' && Number.isFinite(itemObj.prepTimeMinutes)
          ? Math.max(0, Math.min(180, Math.round(itemObj.prepTimeMinutes)))
          : undefined;
      if (
        !name ||
        !Number.isFinite(quantity) ||
        quantity < 1 ||
        quantity > 50 ||
        !Number.isFinite(unitPrice) ||
        unitPrice < 0 ||
        unitPrice > 10000
      ) {
        continue;
      }
      items.push({ name, quantity, unitPrice, itemType, prepTimeMinutes });
    }

    if (items.length === 0) {
      res.status(400).json({ error: 'missing_order_items' });
      return;
    }

    const emailConfigured = isMailerConfigured();
    const merchant = getMerchantSettlementAccount();
    let emailSent = false;

    const finalRecipient = recipientEmail || callerEmail;
    if (finalRecipient && emailConfigured) {
      const claimed = claimOrderEmailDispatch(orderNumber, event, finalRecipient, 'smtp');
      if (claimed) {
        const emailResult = await sendOrderNotificationEmail({
          to: finalRecipient,
          event,
          orderId,
          orderNumber,
          orderType,
          customerName,
          campusId,
          paymentMethod,
          paymentStatus,
          paymentRef,
          settledToLabel: `${merchant.account_holder_name} (${merchant.bank_name} •••• ${merchant.account_last4})`,
          totalAmount: Math.round(totalAmount * 100) / 100,
          orderDate,
          estimatedPrepMinutes,
          hasMadeToOrder,
          language,
          trackOrderUrl: buildTrackOrderUrl(orderNumber),
          items,
        }).catch(() => ({ sent: false }));
        emailSent = emailResult.sent;
        if (!emailSent) {
          releaseOrderEmailDispatch(orderNumber, event);
        }
      } else {
        emailSent = true;
      }
    }

    res.json({
      ok: true,
      emailSent,
      emailConfigured,
    });
  })
);

notificationRouter.get(
  '/email-status',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    res.json({
      emailConfigured: isMailerConfigured(),
      dispatches: listOrderEmailDispatches(400),
    });
  })
);

notificationRouter.post(
  '/gmail-dispatch/claim',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const orderNumber =
      typeof body.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const event = typeof body.event === 'string' ? (body.event as OrderEmailEvent) : null;
    const recipientEmail =
      typeof body.recipientEmail === 'string' ? body.recipientEmail.trim().toLowerCase().slice(0, 254) : '';

    if (
      !event ||
      !VALID_EVENTS.has(event) ||
      !ORDER_NUMBER_RE.test(orderNumber) ||
      !EMAIL_RE.test(recipientEmail)
    ) {
      res.status(400).json({ error: 'invalid_dispatch_claim' });
      return;
    }

    const claimed = claimOrderEmailDispatch(orderNumber, event, recipientEmail, 'gmail');
    res.json({ ok: true, claimed });
  })
);

notificationRouter.post(
  '/gmail-dispatch/release',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const orderNumber =
      typeof body.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const event = typeof body.event === 'string' ? (body.event as OrderEmailEvent) : null;

    if (!event || !VALID_EVENTS.has(event) || !ORDER_NUMBER_RE.test(orderNumber)) {
      res.status(400).json({ error: 'invalid_dispatch_release' });
      return;
    }

    releaseOrderEmailDispatch(orderNumber, event);
    res.json({ ok: true });
  })
);
