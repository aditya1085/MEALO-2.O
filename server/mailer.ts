// AI-assisted draft - reviewed by team
// Transactional email sender via SMTP (nodemailer) for signup verification and password reset codes.

import nodemailer from 'nodemailer';
import type { LanguageCode } from './auth.ts';

function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim() || '';
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS || '';
  const from = process.env.SMTP_FROM?.trim() || user;
  return { host, port, secure, user, pass, from };
}

export function isMailerConfigured(): boolean {
  const { host, user, pass } = getSmtpConfig();
  return Boolean(host && user && pass);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_ORDER_NUMBER_RE = /^[A-Z0-9-]{2,24}$/;

export function buildTrackOrderUrl(orderNumber?: string): string | null {
  const rawBase = process.env.APP_URL?.trim() || '';
  if (!rawBase) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const target = new URL('/student', parsed.origin);
  target.searchParams.set('tab', 'orders');
  const cleanOrder = (orderNumber || '').trim().toUpperCase();
  if (SAFE_ORDER_NUMBER_RE.test(cleanOrder)) {
    target.searchParams.set('order', cleanOrder);
  }
  return target.toString();
}

function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function createTransporter() {
  const cfg = getSmtpConfig();
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export async function sendVerificationEmail(params: {
  to: string;
  name: string;
  campusId: string;
  code: string;
  language: LanguageCode;
}): Promise<void> {
  const { from } = getSmtpConfig();
  const transporter = createTransporter();
  const safeName = escapeHtml(params.name);
  const safeCampusId = escapeHtml(params.campusId);
  const safeCode = escapeHtml(params.code);

  const isHindi = params.language === 'hi';
  const subject = isHindi
    ? `MEALO ईमेल सत्यापन कोड: ${params.code}`
    : `MEALO email verification code: ${params.code}`;

  const text = isHindi
    ? `नमस्ते ${params.name},\n\nआपकी कैंपस आईडी (${params.campusId}) के लिए MEALO ईमेल सत्यापन कोड है: ${params.code}\n\nयह कोड 10 मिनट में समाप्त हो जाएगा। अगर आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें।`
    : `Hi ${params.name},\n\nYour MEALO verification code for Campus ID ${params.campusId} is: ${params.code}\n\nThis code expires in 10 minutes. If you did not create an account, you can ignore this email.`;

  const html = `
    <div style="font-family: Arial, sans-serif; background:#F7F2E8; padding:24px; color:#1B243B;">
      <div style="max-width:480px; margin:0 auto; background:#FFFFFF; border:1px solid #E4DDD0; border-radius:20px; padding:24px;">
        <p style="margin:0 0 8px; font-size:20px; font-weight:700; color:#17378C;">MEALO</p>
        <p style="margin:0 0 16px; font-size:14px; color:#5A6275;">
          ${isHindi ? `नमस्ते ${safeName} (${safeCampusId}),` : `Hi ${safeName} (${safeCampusId}),`}
        </p>
        <p style="margin:0 0 16px; font-size:15px;">
          ${isHindi ? 'अपना खाता सत्यापित करने के लिए यह 6-अंकीय कोड दर्ज करें:' : 'Enter this 6-digit code to verify your email address:'}
        </p>
        <div style="background:#E9EFFB; border:1px solid #CFD9F2; border-radius:14px; padding:16px; text-align:center; font-size:28px; font-weight:700; letter-spacing:6px; color:#17378C;">
          ${safeCode}
        </div>
        <p style="margin:16px 0 0; font-size:12px; color:#5A6275;">
          ${isHindi ? 'यह कोड 10 मिनट के लिए वैध है।' : 'This code expires in 10 minutes. Ignore this email if you did not sign up.'}
        </p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from,
    to: params.to,
    subject,
    text,
    html,
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  name: string;
  code: string;
  language: LanguageCode;
}): Promise<void> {
  const { from } = getSmtpConfig();
  const transporter = createTransporter();
  const safeName = escapeHtml(params.name);
  const safeCode = escapeHtml(params.code);

  const isHindi = params.language === 'hi';
  const subject = isHindi
    ? `MEALO पासवर्ड रीसेट कोड: ${params.code}`
    : `MEALO password reset code: ${params.code}`;

  const text = isHindi
    ? `नमस्ते ${params.name},\n\nआपका MEALO पासवर्ड रीसेट कोड है: ${params.code}\n\nयह कोड 10 मिनट में समाप्त हो जाएगा। अगर आपने पासवर्ड रीसेट का अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें।`
    : `Hi ${params.name},\n\nYour MEALO password reset code is: ${params.code}\n\nThis code expires in 10 minutes. If you did not request a password reset, please ignore this email.`;

  const html = `
    <div style="font-family: Arial, sans-serif; background:#F7F2E8; padding:24px; color:#1B243B;">
      <div style="max-width:480px; margin:0 auto; background:#FFFFFF; border:1px solid #E4DDD0; border-radius:20px; padding:24px;">
        <p style="margin:0 0 8px; font-size:20px; font-weight:700; color:#17378C;">MEALO</p>
        <p style="margin:0 0 16px; font-size:14px; color:#5A6275;">
          ${isHindi ? `नमस्ते ${safeName},` : `Hi ${safeName},`}
        </p>
        <p style="margin:0 0 16px; font-size:15px;">
          ${isHindi ? 'नया पासवर्ड सेट करने के लिए यह 6-अंकीय कोड दर्ज करें:' : 'Enter this 6-digit code to reset your MEALO password:'}
        </p>
        <div style="background:#FFF9ED; border:1px solid #E5A11E; border-radius:14px; padding:16px; text-align:center; font-size:28px; font-weight:700; letter-spacing:6px; color:#17378C;">
          ${safeCode}
        </div>
        <p style="margin:16px 0 0; font-size:12px; color:#5A6275;">
          ${isHindi ? 'यह कोड 10 मिनट के लिए वैध है।' : 'This code expires in 10 minutes. Ignore this email if you did not request a reset.'}
        </p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from,
    to: params.to,
    subject,
    text,
    html,
  });
}

export type OrderEmailEvent =
  | 'payment_pending'
  | 'received'
  | 'preparing'
  | 'ready'
  | 'collected'
  | 'cancelled';

export interface OrderNotificationEmailPayload {
  to: string;
  event: OrderEmailEvent;
  orderId: string;
  orderNumber: string;
  orderType: 'online' | 'walk_in';
  customerName: string;
  campusId: string;
  paymentMethod: 'upi' | 'card' | 'campus_wallet' | 'cash_counter';
  paymentStatus: 'pending' | 'paid';
  paymentRef?: string;
  settledToLabel?: string;
  totalAmount: number;
  orderDate: string;
  estimatedPrepMinutes?: number;
  hasMadeToOrder?: boolean;
  language: LanguageCode;
  trackOrderUrl?: string | null;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    itemType?: 'ready_to_serve' | 'made_to_order';
    prepTimeMinutes?: number;
  }>;
}

function getEmailPaymentMethodLabel(
  method: OrderNotificationEmailPayload['paymentMethod'],
  isHindi: boolean
): string {
  switch (method) {
    case 'upi':
      return isHindi ? 'डायरेक्ट UPI (QR स्कैन)' : 'Direct UPI (GPay / PhonePe / Paytm)';
    case 'card':
      return isHindi ? 'डेबिट / क्रेडिट कार्ड' : 'Debit / Credit Card';
    case 'campus_wallet':
      return isHindi ? 'कैंपस वॉलेट' : 'Campus Wallet';
    case 'cash_counter':
      return isHindi ? 'काउंटर पर नकद' : 'Pay at Counter (Cash)';
  }
}

export async function sendOrderNotificationEmail(
  payload: OrderNotificationEmailPayload
): Promise<{ sent: boolean; reason?: string }> {
  if (!isMailerConfigured()) {
    return { sent: false, reason: 'smtp_not_configured' };
  }

  const { from } = getSmtpConfig();
  const transporter = createTransporter();
  const isHindi = payload.language === 'hi';

  const safeName = escapeHtml(payload.customerName);
  const safeOrderNumber = escapeHtml(payload.orderNumber);
  const safeOrderId = escapeHtml(payload.orderId);
  const safeCampusId = escapeHtml(payload.campusId || '—');
  const safeSettledTo = escapeHtml(payload.settledToLabel || 'MEALO Campus Canteen');
  const safeDate = escapeHtml(payload.orderDate || '');
  const safePaymentMethod = escapeHtml(getEmailPaymentMethodLabel(payload.paymentMethod, isHindi));
  const safePaymentRef = escapeHtml(payload.paymentRef || '—');
  const isPaid = payload.paymentStatus === 'paid';
  const finalTotal = Math.round(payload.totalAmount * 100) / 100;

  const resolvedTrackUrl =
    sanitizeHttpUrl(payload.trackOrderUrl) ?? buildTrackOrderUrl(payload.orderNumber);
  const safeTrackUrl = resolvedTrackUrl ? escapeHtml(resolvedTrackUrl) : '';
  const showTrackButton = Boolean(safeTrackUrl);

  const subject = (() => {
    switch (payload.event) {
      case 'payment_pending':
        return isHindi
          ? `MEALO टोकन #${payload.orderNumber} — भुगतान बाकी है`
          : `MEALO Token #${payload.orderNumber} — Payment Pending`;
      case 'received':
        return isHindi
          ? `MEALO डिजिटल बिल और टोकन #${payload.orderNumber} — ऑर्डर कन्फर्म`
          : `MEALO Digital Bill & Token #${payload.orderNumber} — Order Confirmed`;
      case 'preparing':
        return isHindi
          ? `MEALO टोकन #${payload.orderNumber} — आपका ऑर्डर स्वीकार किया गया और बन रहा है`
          : `MEALO Token #${payload.orderNumber} — Order Confirmed & Preparing`;
      case 'ready':
        return isHindi
          ? `MEALO टोकन #${payload.orderNumber} — काउंटर पर तैयार है`
          : `MEALO Token #${payload.orderNumber} — Ready for Pickup`;
      case 'collected':
        return isHindi
          ? `MEALO ऑर्डर #${payload.orderNumber} — पूरा हो गया`
          : `MEALO Order #${payload.orderNumber} — Collected & Completed`;
      case 'cancelled':
        return isHindi
          ? `MEALO ऑर्डर #${payload.orderNumber} — रद्द किया गया`
          : `MEALO Order #${payload.orderNumber} — Cancelled`;
    }
  })();

  const statusText = (() => {
    switch (payload.event) {
      case 'payment_pending':
        return isHindi ? 'भुगतान बाकी है' : 'Payment Pending';
      case 'received':
        return isHindi ? 'ऑर्डर कन्फर्म (मिल गया)' : 'Order Confirmed (Received)';
      case 'preparing':
        return isHindi ? 'ऑर्डर स्वीकार · तैयार हो रहा है' : 'Confirmed · Preparing in Kitchen';
      case 'ready':
        return isHindi ? 'काउंटर पर तैयार है' : 'Ready for Pickup';
      case 'collected':
        return isHindi ? 'ले लिया गया (पूरा हुआ)' : 'Completed & Collected';
      case 'cancelled':
        return isHindi ? 'रद्द किया गया' : 'Cancelled';
    }
  })();

  const introText = (() => {
    switch (payload.event) {
      case 'payment_pending':
        return isHindi
          ? 'आपका ऑर्डर बनाया गया है लेकिन भुगतान अभी बाकी है। कृपया कैंटीन के UPI QR पर भुगतान करें या काउंटर पर नकद देकर ऑर्डर कन्फर्म करें।'
          : 'Your order has been reserved and is awaiting payment. Please complete Direct UPI payment or pay at the canteen counter to confirm your order.';
      case 'received':
        return isHindi
          ? 'आपका भुगतान सफल हो गया है और आपका ऑर्डर किचन में भेज दिया गया है। काउंटर पर अपना टोकन दिखाएं।'
          : 'Your payment has been received and your order is confirmed! Show your token number at the canteen counter when ready.';
      case 'preparing':
        return isHindi
          ? 'कैंटीन ने आपका ऑर्डर स्वीकार कर लिया है और अब यह तैयार हो रहा है। तैयार होते ही आपको सूचित किया जाएगा।'
          : 'The canteen team has accepted your order and started preparing it now. We will let you know as soon as it is ready at the counter.';
      case 'ready':
        return isHindi
          ? 'आपका ऑर्डर काउंटर पर तैयार है! कृपया आकर अपना खाना लें और अपना टोकन दिखाएं।'
          : 'Your canteen order is ready at the counter! Please pick it up with your token number.';
      case 'collected':
        return isHindi
          ? 'आपका ऑर्डर सफलतापूर्वक पूरा हो गया है। धन्यवाद!'
          : 'Your order has been collected and completed. Thank you!';
      case 'cancelled':
        return isHindi
          ? 'आपका कैंटीन ऑर्डर रद्द कर दिया गया है।'
          : 'Your canteen order has been cancelled.';
    }
  })();

  const estimatedPrepLabel =
    payload.hasMadeToOrder &&
    typeof payload.estimatedPrepMinutes === 'number' &&
    payload.estimatedPrepMinutes > 0
      ? isHindi
        ? `लगभग ${Math.round(payload.estimatedPrepMinutes)} मिनट`
        : `Approx. ${Math.round(payload.estimatedPrepMinutes)} minutes`
      : isHindi
        ? 'तुरंत उपलब्ध (0–2 मिनट)'
        : 'Available Instantly (0–2 Minutes)';

  const prepDisclaimer = isHindi
    ? 'तैयारी का समय अनुमानित है और कैंटीन के कार्यभार के अनुसार बदल सकता है।'
    : 'Preparation time is approximate and may vary based on canteen workload.';

  const rowsHtml = payload.items
    .map((item) => {
      const unitPrice = Math.round(item.unitPrice * 100) / 100;
      const lineTotal = Math.round(item.unitPrice * item.quantity * 100) / 100;
      const itemSubTag =
        item.itemType === 'made_to_order'
          ? isHindi
            ? `ऑर्डर पर तैयार · लगभग ${Math.max(1, Math.round(item.prepTimeMinutes ?? 10))} मिनट`
            : `Made to Order · ~${Math.max(1, Math.round(item.prepTimeMinutes ?? 10))} min`
          : item.itemType === 'ready_to_serve'
            ? isHindi
              ? 'तुरंत उपलब्ध (0–2 मिनट)'
              : 'Ready to Serve · 0–2 min'
            : '';
      return `
        <tr>
          <td style="padding:9px 8px; border-bottom:1px solid #E4DDD0; color:#1B243B; font-size:13px;">
            <strong style="color:#1B243B;">${escapeHtml(item.name)}</strong>
            ${itemSubTag ? `<div style="font-size:11px; color:#5A6275; margin-top:2px;">${escapeHtml(itemSubTag)}</div>` : ''}
          </td>
          <td style="padding:9px 8px; border-bottom:1px solid #E4DDD0; color:#1B243B; font-size:13px; text-align:center;">${item.quantity}</td>
          <td style="padding:9px 8px; border-bottom:1px solid #E4DDD0; color:#5A6275; font-size:13px; text-align:right;">₹${unitPrice}</td>
          <td style="padding:9px 8px; border-bottom:1px solid #E4DDD0; color:#17378C; font-weight:700; font-size:13px; text-align:right;">₹${lineTotal}</td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <div style="font-family: Arial, sans-serif; background:#F7F2E8; padding:24px 12px; color:#1B243B;">
      <div style="max-width:580px; margin:0 auto; background:#FFFFFF; border:1px solid #E4DDD0; border-radius:20px; overflow:hidden;">
        <div style="background:#17378C; padding:20px 24px; color:#FFFFFF;">
          <p style="margin:0; font-size:20px; font-weight:800;">MEALO</p>
          <p style="margin:4px 0 0; font-size:13px; color:#DCE5FA;">${escapeHtml(statusText)}</p>
        </div>

        <div style="padding:24px;">
          <p style="margin:0 0 16px; font-size:14px; line-height:1.6; color:#374151;">
            ${isHindi ? `नमस्ते <strong>${safeName}</strong>,` : `Hi <strong>${safeName}</strong>,`} ${introText}
          </p>

          <div style="background:#FAF7F0; border:1px solid #E4DDD0; border-radius:14px; padding:16px; margin-bottom:18px;">
            <table style="width:100%; border-collapse:collapse;">
              <tr>
                <td>
                  <p style="margin:0; font-size:11px; font-weight:700; color:#5A6275; text-transform:uppercase;">
                    ${isHindi ? 'टोकन नंबर' : 'TOKEN NUMBER'}
                  </p>
                  <p style="margin:4px 0 0; font-size:26px; font-weight:800; color:#17378C;">#${safeOrderNumber}</p>
                </td>
                <td style="text-align:right;">
                  <p style="margin:0; font-size:11px; font-weight:700; color:#5A6275; text-transform:uppercase;">
                    ${isPaid ? (isHindi ? 'कुल भुगतान' : 'TOTAL PAID') : (isHindi ? 'देय राशि' : 'AMOUNT DUE')}
                  </p>
                  <p style="margin:4px 0 0; font-size:24px; font-weight:800; color:${isPaid ? '#1B6B4A' : '#B77911'};">₹${finalTotal}</p>
                </td>
              </tr>
            </table>
          </div>

          <table style="width:100%; border-collapse:collapse; margin-bottom:16px;">
            <thead>
              <tr style="background:#FAF7F0; border-bottom:1px solid #E4DDD0;">
                <th style="padding:8px; text-align:left; font-size:11px; color:#5A6275;">${isHindi ? 'व्यंजन' : 'Item'}</th>
                <th style="padding:8px; text-align:center; font-size:11px; color:#5A6275;">${isHindi ? 'मात्रा' : 'Qty'}</th>
                <th style="padding:8px; text-align:right; font-size:11px; color:#5A6275;">${isHindi ? 'दर' : 'Rate'}</th>
                <th style="padding:8px; text-align:right; font-size:11px; color:#5A6275;">${isHindi ? 'कुल' : 'Total'}</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>

          <table style="width:100%; border-collapse:collapse; background:#FAF7F0; border:1px solid #E4DDD0; border-radius:12px;">
            <tr>
              <td style="padding:8px 12px; font-size:12px; color:#5A6275;">${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}</td>
              <td style="padding:8px 12px; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeOrderId}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'कैंपस आईडी' : 'Campus ID'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeCampusId}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'तारीख' : 'Order Date'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeDate}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'अनुमानित तैयारी समय' : 'Estimated Preparation Time'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#17378C; text-align:right;">${escapeHtml(estimatedPrepLabel)}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'भुगतान विधि' : 'Payment Method'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safePaymentMethod}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'भुगतान संदर्भ / UTR' : 'Payment Ref / UTR'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#17378C; text-align:right;">${safePaymentRef}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'भुगतान स्थिति' : 'Payment Status'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:${isPaid ? '#1B6B4A' : '#B77911'}; text-align:right;">${isPaid ? (isHindi ? 'सफल (PAID)' : 'Paid') : (isHindi ? 'बाकी है' : 'Pending')}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'प्राप्तकर्ता खाता' : 'Settled To'}</td>
              <td style="padding:8px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:600; color:#1B243B; text-align:right;">${safeSettledTo}</td>
            </tr>
          </table>

          <p style="margin:10px 0 0; font-size:11px; color:#5A6275; font-style:italic;">
            ${escapeHtml(prepDisclaimer)}
          </p>

          ${
            showTrackButton
              ? `
          <div style="text-align:center; margin-top:20px;">
            <a href="${safeTrackUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block; background:#17378C; color:#FFFFFF; text-decoration:none; font-weight:700; font-size:14px; padding:11px 24px; border-radius:999px;">
              ${isHindi ? 'ऑर्डर ट्रैक करें →' : 'Track Your Order →'}
            </a>
          </div>
          `
              : ''
          }
        </div>
      </div>
    </div>
  `;

  const textItems = payload.items
    .map((item) => `- ${item.name} x ${item.quantity} = INR ${Math.round(item.unitPrice * item.quantity * 100) / 100}`)
    .join('\n');

  const text = [
    subject,
    '',
    introText,
    '',
    `Token: #${payload.orderNumber}`,
    `Order ID: ${payload.orderId}`,
    `Customer: ${payload.customerName}`,
    `Campus ID: ${payload.campusId || 'N/A'}`,
    `Order Date: ${payload.orderDate}`,
    `Estimated Preparation Time: ${estimatedPrepLabel}`,
    `Payment Method: ${getEmailPaymentMethodLabel(payload.paymentMethod, isHindi)}`,
    `Payment Ref: ${payload.paymentRef || 'N/A'}`,
    `Payment Status: ${isPaid ? 'Paid' : 'Pending'}`,
    `Settled To: ${payload.settledToLabel || 'MEALO Campus Canteen'}`,
    '',
    textItems,
    '',
    `${isPaid ? 'Total Paid' : 'Total Due'}: INR ${finalTotal}`,
    resolvedTrackUrl ? `Track your order: ${resolvedTrackUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    await transporter.sendMail({
      from,
      to: payload.to,
      subject,
      text,
      html,
    });
    return { sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'smtp_send_failed';
    return { sent: false, reason: message.slice(0, 240) };
  }
}

export async function sendWasteNotificationEmail(params: {
  to: string;
  recipientName: string;
  title: string;
  message: string;
  requestCode: string;
  canteenName: string;
  wasteType: string;
  quantityLabel: string;
  pickupLocation: string;
  scheduleLabel?: string;
  portalPath: '/admin' | '/staff' | '/waste_collector';
}): Promise<{ sent: boolean; reason?: string }> {
  if (!isMailerConfigured() || !params.to.trim()) {
    return { sent: false, reason: 'smtp_not_configured' };
  }

  const { from } = getSmtpConfig();
  const transporter = createTransporter();

  const safeRecipient = escapeHtml(params.recipientName || 'Team Member');
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const safeCode = escapeHtml(params.requestCode);
  const safeCanteen = escapeHtml(params.canteenName);
  const safeType = escapeHtml(params.wasteType);
  const safeQty = escapeHtml(params.quantityLabel);
  const safeLocation = escapeHtml(params.pickupLocation);
  const safeSchedule = escapeHtml(params.scheduleLabel || '');

  let portalUrl: string | null = null;
  const rawBase = process.env.APP_URL?.trim() || '';
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        portalUrl = new URL(params.portalPath, parsed.origin).toString();
      }
    } catch {
      portalUrl = null;
    }
  }
  const safePortalUrl = portalUrl ? escapeHtml(portalUrl) : '';

  const html = `
    <div style="font-family: Arial, sans-serif; background:#F7F2E8; padding:24px; color:#1B243B;">
      <div style="max-width:560px; margin:0 auto; background:#FFFFFF; border:1px solid #E4DDD0; border-radius:20px; padding:24px;">
        <p style="margin:0 0 6px; font-size:20px; font-weight:700; color:#17378C;">MEALO · Waste Management</p>
        <p style="margin:0 0 14px; font-size:15px; font-weight:700; color:#1B243B;">${safeTitle}</p>
        <p style="margin:0 0 16px; font-size:14px; color:#5A6275;">Hi ${safeRecipient}, ${safeMessage}</p>
        <table style="width:100%; border-collapse:collapse; background:#FAF7F0; border:1px solid #E4DDD0; border-radius:12px;">
          <tr>
            <td style="padding:10px 12px; font-size:12px; color:#5A6275;">Request Code</td>
            <td style="padding:10px 12px; font-size:12px; font-weight:700; color:#17378C; text-align:right;">${safeCode}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">Canteen</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeCanteen}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">Waste Type & Quantity</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B6B4A; text-align:right;">${safeType} · ${safeQty}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">Pickup Location</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeLocation}</td>
          </tr>
          ${
            safeSchedule
              ? `<tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">Scheduled Pickup</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#17378C; text-align:right;">${safeSchedule}</td>
          </tr>`
              : ''
          }
        </table>
        ${
          safePortalUrl
            ? `<div style="text-align:center; margin-top:20px;">
          <a href="${safePortalUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block; background:#17378C; color:#FFFFFF; text-decoration:none; font-weight:700; font-size:14px; padding:11px 24px; border-radius:999px;">
            Open MEALO Dashboard →
          </a>
        </div>`
            : ''
        }
      </div>
    </div>
  `;

  const text = [
    `MEALO Waste Management — ${params.title}`,
    `Hi ${params.recipientName || 'Team Member'}, ${params.message}`,
    '',
    `Request Code: ${params.requestCode}`,
    `Canteen: ${params.canteenName}`,
    `Waste Type & Quantity: ${params.wasteType} · ${params.quantityLabel}`,
    `Pickup Location: ${params.pickupLocation}`,
    params.scheduleLabel ? `Scheduled Pickup: ${params.scheduleLabel}` : '',
    portalUrl ? `Dashboard: ${portalUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  await transporter.sendMail({
    from,
    to: params.to,
    subject: `MEALO Waste Management — ${params.title} (${params.requestCode})`,
    text,
    html,
  });

  return { sent: true };
}


