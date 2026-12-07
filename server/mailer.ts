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

export type OrderEmailEvent = 'payment_pending' | 'received' | 'ready' | 'collected' | 'cancelled';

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
  language: LanguageCode;
  trackOrderUrl?: string | null;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
  }>;
}

function getEmailPaymentMethodLabel(
  method: OrderNotificationEmailPayload['paymentMethod'],
  isHindi: boolean
): string {
  switch (method) {
    case 'upi':
      return isHindi ? 'डायरेक्ट UPI (QR स्कैन)' : 'Direct UPI (QR Scan)';
    case 'card':
      return isHindi ? 'डेबिट / क्रेडिट कार्ड' : 'Debit / Credit Card';
    case 'campus_wallet':
      return isHindi ? 'कैंपस वॉलेट' : 'Campus Wallet';
    case 'cash_counter':
      return isHindi ? 'काउंटर पर नकद' : 'Cash at Counter';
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
  const safePaymentRef = escapeHtml(payload.paymentRef || '');
  const isPaid = payload.paymentStatus === 'paid';

  const resolvedTrackUrl =
    sanitizeHttpUrl(payload.trackOrderUrl) ?? buildTrackOrderUrl(payload.orderNumber);
  const safeTrackUrl = resolvedTrackUrl ? escapeHtml(resolvedTrackUrl) : '';
  const showTrackButton =
    Boolean(safeTrackUrl) &&
    (payload.event === 'received' ||
      payload.event === 'ready' ||
      payload.event === 'payment_pending' ||
      payload.event === 'collected');

  const subject = (() => {
    switch (payload.event) {
      case 'payment_pending':
        return isHindi
          ? `MEALO टोकन #${payload.orderNumber} — भुगतान बाकी है (ऑर्डर कन्फर्म नहीं)`
          : `MEALO Token #${payload.orderNumber} — Payment Pending (Not Confirmed Yet)`;
      case 'received':
        return isHindi
          ? `आपका MEALO ऑर्डर #${payload.orderNumber} कन्फर्म हो गया है!`
          : `Your MEALO Order #${payload.orderNumber} Has Been Confirmed!`;
      case 'ready':
        return isHindi
          ? `MEALO टोकन #${payload.orderNumber} — काउंटर पर तैयार है`
          : `MEALO Token #${payload.orderNumber} — Ready for Pickup`;
      case 'collected':
        return isHindi
          ? `MEALO ऑर्डर #${payload.orderNumber} — पूरा हो गया (रसीद)`
          : `MEALO Order #${payload.orderNumber} — Completed & Collected`;
      case 'cancelled':
        return isHindi
          ? `MEALO ऑर्डर #${payload.orderNumber} — रद्द किया गया`
          : `MEALO Order #${payload.orderNumber} — Cancelled`;
    }
  })();

  const badgeColors: Record<OrderEmailEvent, { bg: string; fg: string; labelEn: string; labelHi: string }> = {
    payment_pending: { bg: '#FFF3D6', fg: '#B77911', labelEn: 'Payment Pending · Not Confirmed', labelHi: 'भुगतान बाकी · कन्फर्म नहीं' },
    received: { bg: '#DCF0E6', fg: '#1B6B4A', labelEn: 'Order Confirmed · Paid', labelHi: 'ऑर्डर कन्फर्म · भुगतान सफल' },
    ready: { bg: '#DCF0E6', fg: '#1B6B4A', labelEn: 'Ready for Pickup', labelHi: 'पिकअप के लिए तैयार' },
    collected: { bg: '#DCF0E6', fg: '#1B6B4A', labelEn: 'Order Completed & Collected', labelHi: 'ऑर्डर पूरा और दे दिया गया' },
    cancelled: { bg: '#FDECEC', fg: '#C03B2B', labelEn: 'Order Cancelled', labelHi: 'ऑर्डर रद्द' },
  };

  const badge = badgeColors[payload.event];
  const introText = (() => {
    switch (payload.event) {
      case 'payment_pending':
        return isHindi
          ? 'भुगतान अभी पूरा नहीं हुआ है — कृपया पहले भुगतान की पुष्टि करें। जब तक भुगतान पूरा नहीं होता, आपका ऑर्डर कन्फर्म नहीं होगा।'
          : 'Payment is not done yet — please confirm your payment first. Your order is not confirmed until payment is completed.';
      case 'received':
        return isHindi
          ? 'आपका ऑर्डर कन्फर्म हो गया है और किचन में भेज दिया गया है! नीचे दिए गए लिंक से अपने ऑर्डर की लाइव स्थिति ट्रैक करें और तैयार होने पर काउंटर पर टोकन नंबर दिखाएं।'
          : 'Your order has been confirmed and sent to the kitchen! Use the button below to track your live order status and show your Token Number at the counter once Ready.';
      case 'ready':
        return isHindi
          ? 'आपका ऑर्डर काउंटर पर तैयार है! कृपया आकर अपना खाना लें।'
          : 'Your canteen order is ready at the counter! Please pick it up with your Token Number.';
      case 'collected':
        return isHindi
          ? 'आपका ऑर्डर सफलतापूर्वक पूरा हो गया है और आपको दे दिया गया है। नीचे आपकी अंतिम रसीद है।'
          : 'Your order has been completed and collected. Below is your final MEALO bill receipt for your records.';
      case 'cancelled':
        return isHindi
          ? 'आपका कैंटीन ऑर्डर रद्द कर दिया गया है।'
          : 'Your canteen order has been cancelled.';
    }
  })();

  const rowsHtml = payload.items
    .map((item) => {
      const lineTotal = Math.round(item.unitPrice * item.quantity * 100) / 100;
      return `
        <tr>
          <td style="padding:10px 8px; border-bottom:1px solid #E4DDD0; color:#1B243B; font-size:14px;">${escapeHtml(item.name)}</td>
          <td style="padding:10px 8px; border-bottom:1px solid #E4DDD0; color:#5A6275; font-size:14px; text-align:center;">${item.quantity}</td>
          <td style="padding:10px 8px; border-bottom:1px solid #E4DDD0; color:#17378C; font-weight:700; font-size:14px; text-align:right;">₹${lineTotal}</td>
        </tr>
      `;
    })
    .join('');

  const paymentSummaryText = isPaid
    ? isHindi
      ? `भुगतान सफल (${safePaymentMethod}${safePaymentRef ? ` · Ref: ${safePaymentRef}` : ''})`
      : `Paid via ${safePaymentMethod}${safePaymentRef ? ` · Ref: ${safePaymentRef}` : ''}`
    : isHindi
      ? `भुगतान बाकी है (${safePaymentMethod}) — कृपया पहले भुगतान की पुष्टि करें`
      : `Payment Pending (${safePaymentMethod}) — Please confirm payment first`;

  const html = `
    <div style="font-family: Arial, sans-serif; background:#F7F2E8; padding:24px; color:#1B243B;">
      <div style="max-width:560px; margin:0 auto; background:#FFFFFF; border:1px solid #E4DDD0; border-radius:20px; padding:24px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <p style="margin:0; font-size:22px; font-weight:700; color:#17378C;">MEALO</p>
          <span style="display:inline-block; padding:6px 12px; border-radius:999px; background:${badge.bg}; color:${badge.fg}; font-size:12px; font-weight:700;">
            ${isHindi ? badge.labelHi : badge.labelEn}
          </span>
        </div>

        <p style="margin:0 0 16px; font-size:14px; color:#5A6275;">
          ${isHindi ? `नमस्ते ${safeName},` : `Hi ${safeName},`} ${introText}
        </p>

        <div style="background:#17378C; color:#FFFFFF; border-radius:16px; padding:18px; margin-bottom:18px;">
          <table style="width:100%; border-collapse:collapse;">
            <tr>
              <td>
                <p style="margin:0; font-size:11px; color:rgba(255,255,255,0.75);">${isHindi ? 'टोकन नंबर' : 'PICKUP TOKEN'}</p>
                <p style="margin:4px 0 0; font-size:28px; font-weight:700; color:#FFFFFF;">#${safeOrderNumber}</p>
              </td>
              <td style="text-align:right;">
                <p style="margin:0; font-size:11px; color:rgba(255,255,255,0.75);">${isHindi ? 'कुल बिल' : 'TOTAL BILL'}</p>
                <p style="margin:4px 0 0; font-size:24px; font-weight:700; color:#E5A11E;">₹${payload.totalAmount}</p>
              </td>
            </tr>
          </table>
        </div>

        <table style="width:100%; border-collapse:collapse; margin-bottom:16px; background:#FAF7F0; border:1px solid #E4DDD0; border-radius:12px;">
          <tr>
            <td style="padding:10px 12px; font-size:12px; color:#5A6275;">${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}</td>
            <td style="padding:10px 12px; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeOrderId}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'कैंपस आईडी' : 'Campus ID'}</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#17378C; text-align:right;">${safeCampusId}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'प्राप्तकर्ता खाता (Settled To)' : 'Paid / Payable To'}</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeSettledTo}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'भुगतान' : 'Payment'}</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:${isPaid ? '#1B6B4A' : '#B77911'}; text-align:right;">${paymentSummaryText}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; color:#5A6275;">${isHindi ? 'तारीख / प्रकार' : 'Date / Mode'}</td>
            <td style="padding:10px 12px; border-top:1px solid #E4DDD0; font-size:12px; font-weight:700; color:#1B243B; text-align:right;">${safeDate} · ${payload.orderType === 'walk_in' ? (isHindi ? 'काउंटर' : 'Walk-in') : (isHindi ? 'ऑनलाइन' : 'Online')}</td>
          </tr>
        </table>

        <table style="width:100%; border-collapse:collapse; margin-bottom:20px;">
          <thead>
            <tr style="border-bottom:2px solid #E4DDD0;">
              <th style="padding:8px; text-align:left; font-size:12px; color:#5A6275;">${isHindi ? 'व्यंजन' : 'Dish'}</th>
              <th style="padding:8px; text-align:center; font-size:12px; color:#5A6275;">${isHindi ? 'मात्रा' : 'Qty'}</th>
              <th style="padding:8px; text-align:right; font-size:12px; color:#5A6275;">${isHindi ? 'राशि' : 'Amount'}</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        ${
          showTrackButton
            ? `
        <div style="text-align:center; margin-top:20px; padding-top:16px; border-top:1px solid #E4DDD0;">
          <a href="${safeTrackUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block; background:#17378C; color:#FFFFFF; text-decoration:none; font-weight:700; font-size:14px; padding:12px 28px; border-radius:999px;">
            ${isHindi ? 'अपना ऑर्डर ट्रैक करें →' : 'Track Your Order →'}
          </a>
          <p style="margin:10px 0 0; font-size:11px; color:#5A6275; word-break:break-all;">
            ${isHindi ? 'या यह लिंक खोलें:' : 'Or open this link:'} <a href="${safeTrackUrl}" style="color:#17378C;">${safeTrackUrl}</a>
          </p>
        </div>
        `
            : ''
        }
      </div>
    </div>
  `;

  const textItems = payload.items
    .map((item) => `- ${item.name} x ${item.quantity}: INR ${Math.round(item.unitPrice * item.quantity * 100) / 100}`)
    .join('\n');

  const text = [
    subject,
    introText,
    '',
    `Token No: #${payload.orderNumber}`,
    `Order ID: ${payload.orderId}`,
    `Campus ID: ${payload.campusId || 'N/A'}`,
    `Customer: ${payload.customerName}`,
    `Paid / Payable To: ${payload.settledToLabel || 'MEALO Campus Canteen'}`,
    `Payment: ${paymentSummaryText}`,
    `Date: ${payload.orderDate}`,
    '',
    'Items:',
    textItems,
    '',
    `Total Amount: INR ${payload.totalAmount}`,
    showTrackButton && resolvedTrackUrl
      ? `\n${isHindi ? 'अपना ऑर्डर ट्रैक करें' : 'Track your order'}: ${resolvedTrackUrl}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  await transporter.sendMail({
    from,
    to: payload.to,
    subject,
    text,
    html,
  });

  return { sent: true };
}

