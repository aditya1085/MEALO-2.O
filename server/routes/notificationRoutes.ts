// Authenticated API endpoint sending MEALO digital bills, pickup tokens, and status completion alerts via Email & WhatsApp.

import { Router, type Response } from 'express';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { isMailerConfigured, sendOrderNotificationEmail } from '../mailer.ts';
import { isWhatsappConfigured, sendOrderNotificationWhatsapp, type OrderNotificationEvent } from '../whatsapp.ts';

const VALID_EVENTS = new Set<OrderNotificationEvent>(['received', 'ready', 'collected', 'cancelled']);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ORDER_NUMBER_RE = /^[A-Z0-9-]{2,24}$/;
const CAMPUS_ID_RE = /^(|[A-Z0-9_-]{4,32})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_RE = /^(|\+[1-9]\d{7,14})$/;

interface ValidatedItem {
  name: string;
  quantity: number;
  unitPrice: number;
}

export const notificationRouter = Router();

notificationRouter.post(
  '/order',
  requireFirebaseVerifiedUser,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }

    const event = typeof body.event === 'string' ? (body.event as OrderNotificationEvent) : null;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const orderType = body.orderType === 'walk_in' ? 'walk_in' : 'online';
    const customerName = typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 80) : '';
    const campusId = typeof body.campusId === 'string' ? body.campusId.trim().toUpperCase() : '';
    const recipientEmail =
      typeof body.recipientEmail === 'string' ? body.recipientEmail.trim().toLowerCase().slice(0, 254) : '';
    const recipientWhatsapp =
      typeof body.recipientWhatsapp === 'string' ? body.recipientWhatsapp.trim().slice(0, 20) : '';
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
      !E164_RE.test(recipientWhatsapp) ||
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

    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const items: ValidatedItem[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const itemObj = raw as Record<string, unknown>;
      const name = typeof itemObj.name === 'string' ? itemObj.name.trim().slice(0, 100) : '';
      const quantity = Math.floor(Number(itemObj.quantity));
      const unitPrice = Number(itemObj.unitPrice);
      if (!name || !Number.isFinite(quantity) || quantity < 1 || quantity > 50 || !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10000) {
        continue;
      }
      items.push({ name, quantity, unitPrice });
    }

    if (items.length === 0) {
      res.status(400).json({ error: 'missing_order_items' });
      return;
    }

    const emailConfigured = isMailerConfigured();
    const whatsappConfigured = isWhatsappConfigured();

    const [emailResult, whatsappResult] = await Promise.allSettled([
      recipientEmail
        ? sendOrderNotificationEmail({
            to: recipientEmail,
            event,
            orderId,
            orderNumber,
            orderType,
            customerName,
            campusId,
            whatsappNumber: recipientWhatsapp,
            totalAmount: Math.round(totalAmount * 100) / 100,
            orderDate,
            language,
            items,
          })
        : Promise.resolve({ sent: false, reason: 'no_recipient_email' }),
      recipientWhatsapp
        ? sendOrderNotificationWhatsapp({
            to: recipientWhatsapp,
            event,
            orderId,
            orderNumber,
            orderType,
            customerName,
            campusId,
            totalAmount: Math.round(totalAmount * 100) / 100,
            orderDate,
            language,
            items,
          })
        : Promise.resolve({ sent: false, reason: 'no_recipient_whatsapp' }),
    ]);

    const emailSent = emailResult.status === 'fulfilled' && emailResult.value.sent;
    const whatsappSent = whatsappResult.status === 'fulfilled' && whatsappResult.value.sent;

    res.json({
      ok: true,
      emailSent,
      emailConfigured,
      whatsappSent,
      whatsappConfigured,
    });
  }
);
