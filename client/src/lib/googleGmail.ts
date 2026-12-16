// Client-side Gmail REST API v1 helper using in-memory OAuth Bearer access tokens.

import type { Language } from '../i18n';
import { computeOrderPrepSummary, formatOrderEstimatedPrep } from './menuDefaults';
import type { MerchantSettlementAccount, OrderRecord } from './types';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export type GmailFolderId = 'INBOX' | 'UNREAD' | 'SENT' | 'DRAFT' | 'STARRED' | 'ALL';

export interface GmailProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  internalDate: number;
  from: string;
  to: string;
  subject: string;
  dateHeader: string;
  isUnread: boolean;
  isStarred: boolean;
}

export interface GmailAttachmentMeta {
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  cc: string;
  messageIdHeader: string;
  bodyText: string;
  attachments: GmailAttachmentMeta[];
}

export interface GmailSendPayload {
  to: string;
  cc?: string;
  subject: string;
  body: string;
  htmlBody?: string;
  threadId?: string;
  inReplyTo?: string;
}

interface RawGmailHeader {
  name?: string;
  value?: string;
}

interface RawGmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: RawGmailHeader[];
  body?: {
    size?: number;
    data?: string;
    attachmentId?: string;
  };
  parts?: RawGmailPart[];
}

interface RawGmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: RawGmailPart;
}

async function gmailFetchJson<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 401) {
    throw new Error('google_token_expired');
  }
  if (response.status === 403) {
    throw new Error('google_permission_denied');
  }

  const payload = (await response.json().catch(() => null)) as
    | ({ error?: { message?: string; status?: string } } & T)
    | null;

  if (!response.ok || !payload) {
    throw new Error(payload?.error?.message || `gmail_api_error_${response.status}`);
  }

  return payload;
}

function getHeaderValue(headers: RawGmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => (h.name ?? '').toLowerCase() === target);
  return (match?.value ?? '').trim();
}

function decodeBase64UrlUtf8(encoded: string): string {
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = window.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeMimeHeaderUtf8(value: string): string {
  const cleaned = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(cleaned)) {
    return cleaned;
  }
  const bytes = new TextEncoder().encode(cleaned);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${window.btoa(binary)}?=`;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function htmlToSafePlainText(html: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    for (const bad of Array.from(doc.querySelectorAll('script, style, noscript'))) {
      bad.remove();
    }
    const text = doc.body?.innerText || doc.body?.textContent || '';
    return text.replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

function extractBodyAndAttachments(root: RawGmailPart | undefined): {
  bodyText: string;
  attachments: GmailAttachmentMeta[];
} {
  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];
  const attachments: GmailAttachmentMeta[] = [];

  function walk(part: RawGmailPart | undefined): void {
    if (!part) return;
    const mime = (part.mimeType ?? '').toLowerCase();
    const filename = (part.filename ?? '').trim();

    if (filename && part.body?.attachmentId) {
      attachments.push({
        filename,
        mimeType: mime || 'application/octet-stream',
        size: part.body.size ?? 0,
      });
    } else if (mime === 'text/plain' && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) plainChunks.push(decoded);
    } else if (mime === 'text/html' && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) htmlChunks.push(decoded);
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  }

  walk(root);

  if (plainChunks.length > 0) {
    return { bodyText: plainChunks.join('\n\n'), attachments };
  }
  if (htmlChunks.length > 0) {
    return { bodyText: htmlToSafePlainText(htmlChunks.join('\n')), attachments };
  }
  if (root?.body?.data) {
    const decoded = decodeBase64UrlUtf8(root.body.data).trim();
    if (decoded) {
      return {
        bodyText: (root.mimeType ?? '').toLowerCase().includes('html')
          ? htmlToSafePlainText(decoded)
          : decoded,
        attachments,
      };
    }
  }
  return { bodyText: '', attachments };
}

function decodeHtmlEntities(text: string): string {
  if (!text) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/html');
    return doc.documentElement.textContent ?? text;
  } catch {
    return text;
  }
}

function mapSummary(raw: RawGmailMessage): GmailMessageSummary {
  const headers = raw.payload?.headers;
  const labels = raw.labelIds ?? [];
  return {
    id: raw.id,
    threadId: raw.threadId || raw.id,
    labelIds: labels,
    snippet: decodeHtmlEntities(raw.snippet || ''),
    internalDate: Number(raw.internalDate ?? 0) || Date.now(),
    from: getHeaderValue(headers, 'From') || '(Unknown sender)',
    to: getHeaderValue(headers, 'To'),
    subject: getHeaderValue(headers, 'Subject') || '(No subject)',
    dateHeader: getHeaderValue(headers, 'Date'),
    isUnread: labels.includes('UNREAD'),
    isStarred: labels.includes('STARRED'),
  };
}

function buildRawMimeMessage(payload: GmailSendPayload): string {
  const to = sanitizeHeaderValue(payload.to);
  const cc = payload.cc ? sanitizeHeaderValue(payload.cc) : '';
  const subject = encodeMimeHeaderUtf8(payload.subject || '(No subject)');
  const inReplyTo = payload.inReplyTo ? sanitizeHeaderValue(payload.inReplyTo) : '';

  const commonHeaders: string[] = [
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${subject}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    'MIME-Version: 1.0',
  ];

  const plainBody = payload.body.replace(/\r?\n/g, '\r\n');
  if (payload.htmlBody && payload.htmlBody.trim().length > 0) {
    const boundary = `mealo_alt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const htmlBody = payload.htmlBody.replace(/\r?\n/g, '\r\n');
    const lines = [
      ...commonHeaders,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      plainBody,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      htmlBody,
      '',
      `--${boundary}--`,
    ];
    return encodeBase64UrlUtf8(lines.join('\r\n'));
  }

  const lines: string[] = [
    ...commonHeaders,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    plainBody,
  ];

  return encodeBase64UrlUtf8(lines.join('\r\n'));
}

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildOrderConfirmationEmailContent(params: {
  order: OrderRecord;
  merchant?: MerchantSettlementAccount | null;
  recipientEmail: string;
  language: Language;
}): { subject: string; body: string; htmlBody: string } {
  const { order, merchant, recipientEmail, language } = params;
  const isHindi = language === 'hi';
  const canteenName = merchant?.business_name || 'MEALO College Canteen';
  const customerName = order.customer_name || (order.order_type === 'walk_in' ? 'Walk-in Guest' : 'Student');
  const prepSummary = computeOrderPrepSummary(order.items);
  const prepMins =
    typeof order.estimated_prep_minutes === 'number'
      ? order.estimated_prep_minutes
      : prepSummary.estimatedPrepMinutes;
  const hasMade =
    typeof order.has_made_to_order === 'boolean'
      ? order.has_made_to_order
      : prepSummary.hasMadeToOrder;
  const prepLabel = formatOrderEstimatedPrep(prepMins, hasMade, language);

  const methodLabel = (() => {
    switch (order.payment_method) {
      case 'upi':
        return 'UPI';
      case 'card':
        return 'Card';
      case 'campus_wallet':
        return 'Campus Wallet';
      default:
        return isHindi ? 'काउंटर नकद' : 'Counter Cash';
    }
  })();

  const formattedDate = (() => {
    const dt = new Date(order.created_at);
    if (Number.isNaN(dt.getTime())) return order.order_date || '';
    return dt.toLocaleString(isHindi ? 'hi-IN' : 'en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  })();

  const subject = isHindi
    ? `आपका कॉलेज कैंटीन ऑर्डर कन्फर्म हो गया – टोकन #${order.order_number}`
    : `Your College Canteen Order is Confirmed – Token #${order.order_number}`;

  const textItems =
    order.items.length > 0
      ? order.items
          .map((line) => {
            const name = isHindi ? line.name_hi || line.name_en : line.name_en;
            const total = Math.round(line.unit_price * line.quantity * 100) / 100;
            return `- ${name} x ${line.quantity} (@ ₹${line.unit_price}) = ₹${total}`;
          })
          .join('\n')
      : `- ${order.items_summary || 'Canteen Order Items'}`;

  const body = [
    `${canteenName} — ${isHindi ? 'ऑर्डर कन्फर्मेशन और डिजिटल रसीद' : 'Order Confirmation & Digital Receipt'}`,
    '',
    `${isHindi ? 'नमस्ते' : 'Hello'} ${customerName},`,
    isHindi
      ? 'आपका ऑर्डर और भुगतान सफलतापूर्वक सत्यापित व कन्फर्म हो गया है। किचन में आपका ऑर्डर तैयार किया जा रहा है।'
      : 'Your order and payment have been verified and confirmed. Please show your Order Token at the canteen pickup counter.',
    '',
    `${isHindi ? 'ऑर्डर टोकन' : 'Order Token'}: #${order.order_number}`,
    `${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}: ${order.id}`,
    `${isHindi ? 'तारीख व समय' : 'Date & Time'}: ${formattedDate}`,
    ...(order.campus_id ? [`${isHindi ? 'कैंपस आईडी' : 'Campus ID'}: ${order.campus_id}`] : []),
    `${isHindi ? 'ग्राहक ईमेल' : 'Student Email'}: ${recipientEmail}`,
    `${isHindi ? 'ऑर्डर स्थिति' : 'Order Status'}: ${isHindi ? 'कन्फर्म (CONFIRMED)' : 'CONFIRMED'}`,
    `${isHindi ? 'अनुमानित तैयारी समय' : 'Estimated Preparation Time'}: ${prepLabel}`,
    `${isHindi ? 'भुगतान माध्यम' : 'Payment Method'}: ${methodLabel}`,
    `${isHindi ? 'भुगतान स्थिति' : 'Payment Status'}: PAID`,
    ...(order.payment_ref ? [`${isHindi ? 'ट्रांज़ैक्शन / UTR नंबर' : 'Transaction ID / UTR'}: ${order.payment_ref}`] : []),
    ...(merchant
      ? [
          `${isHindi ? 'प्राप्तकर्ता खाता' : 'Settled To'}: ${merchant.account_holder_name} (${merchant.bank_name} •••• ${merchant.account_last4})`,
        ]
      : []),
    '',
    `${isHindi ? 'ऑर्डर किए गए आइटम' : 'Ordered Items'}:`,
    textItems,
    '',
    `${isHindi ? 'कुल भुगतान राशि' : 'Total Amount Paid'}: ₹${order.total_amount}`,
    '',
    isHindi ? 'MEALO कॉलेज कैंटीन से ऑर्डर करने के लिए धन्यवाद!' : `Thank you for ordering with ${canteenName}!`,
  ].join('\n');

  const htmlRows =
    order.items.length > 0
      ? order.items
          .map((line) => {
            const name = escapeEmailHtml(isHindi ? line.name_hi || line.name_en : line.name_en);
            const total = Math.round(line.unit_price * line.quantity * 100) / 100;
            return `<tr>
              <td style="padding:10px 8px;border-bottom:1px solid #eee;">${name}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:center;">${line.quantity}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;">&#8377;${line.unit_price}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">&#8377;${total}</td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="4" style="padding:10px 8px;">${escapeEmailHtml(order.items_summary || 'Order items')}</td></tr>`;

  const htmlBody = `<div style="margin:0;padding:24px 12px;background:#F6F3EC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1B243B;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E4DDD0;border-radius:20px;overflow:hidden;">
    <div style="background:#1B6B4A;color:#FFFFFF;padding:24px 28px;">
      <p style="margin:0;font-size:12px;letter-spacing:1.2px;text-transform:uppercase;opacity:0.9;">${escapeEmailHtml(canteenName)}</p>
      <h1 style="margin:8px 0 4px;font-size:22px;line-height:1.3;">${isHindi ? 'ऑर्डर कन्फर्म हो गया' : 'Order Confirmed & Receipt Ready'}</h1>
      <p style="margin:0;font-size:13px;opacity:0.92;">${escapeEmailHtml(formattedDate)}</p>
    </div>

    <div style="padding:24px 28px;">
      <div style="background:#EEF8F2;border:1px solid #BFE2CE;border-radius:14px;padding:18px;text-align:center;margin-bottom:20px;">
        <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#1B6B4A;">${isHindi ? 'पिकअप ऑर्डर टोकन' : 'YOUR PICKUP ORDER TOKEN'}</p>
        <p style="margin:6px 0 4px;font-size:34px;font-weight:800;letter-spacing:1px;color:#17378C;">#${escapeEmailHtml(order.order_number)}</p>
        <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#1B6B4A;color:#FFFFFF;font-size:11px;font-weight:700;">PAID &middot; ${escapeEmailHtml(methodLabel)}</span>
      </div>

      <p style="margin:0 0 16px;font-size:14px;line-height:1.5;">
        ${isHindi ? 'नमस्ते' : 'Hello'} <strong>${escapeEmailHtml(customerName)}</strong>,
        ${isHindi ? 'आपका भुगतान सत्यापित हो गया है और आपका ऑर्डर कन्फर्म है।' : 'your payment is verified and your canteen order is confirmed.'}
      </p>

      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;background:#FAF7F0;border-radius:12px;">
        <tr><td style="padding:8px 12px;color:#5A6275;">${isHindi ? 'ऑर्डर आईडी' : 'Order ID'}</td><td style="padding:8px 12px;text-align:right;font-weight:600;">${escapeEmailHtml(order.id)}</td></tr>
        ${order.campus_id ? `<tr><td style="padding:8px 12px;color:#5A6275;">${isHindi ? 'कैंपस आईडी' : 'Campus ID'}</td><td style="padding:8px 12px;text-align:right;font-weight:600;">${escapeEmailHtml(order.campus_id)}</td></tr>` : ''}
        <tr><td style="padding:8px 12px;color:#5A6275;">${isHindi ? 'अनुमानित तैयारी समय' : 'Estimated Prep Time'}</td><td style="padding:8px 12px;text-align:right;font-weight:600;">${escapeEmailHtml(prepLabel)}</td></tr>
        ${order.payment_ref ? `<tr><td style="padding:8px 12px;color:#5A6275;">${isHindi ? 'ट्रांज़ैक्शन / UTR' : 'Transaction ID / UTR'}</td><td style="padding:8px 12px;text-align:right;font-weight:600;">${escapeEmailHtml(order.payment_ref)}</td></tr>` : ''}
        ${merchant ? `<tr><td style="padding:8px 12px;color:#5A6275;">${isHindi ? 'प्राप्तकर्ता' : 'Credited To'}</td><td style="padding:8px 12px;text-align:right;font-weight:600;">${escapeEmailHtml(merchant.account_holder_name)} (${escapeEmailHtml(merchant.bank_name)})</td></tr>` : ''}
      </table>

      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;">
        <thead>
          <tr style="background:#F3EFE6;color:#454D5E;">
            <th style="padding:10px 8px;text-align:left;">${isHindi ? 'आइटम' : 'Item'}</th>
            <th style="padding:10px 8px;text-align:center;">${isHindi ? 'मात्रा' : 'Qty'}</th>
            <th style="padding:10px 8px;text-align:right;">${isHindi ? 'दर' : 'Price'}</th>
            <th style="padding:10px 8px;text-align:right;">${isHindi ? 'राशि' : 'Total'}</th>
          </tr>
        </thead>
        <tbody>${htmlRows}</tbody>
      </table>

      <div style="border-top:2px solid #E4DDD0;padding-top:12px;display:flex;justify-content:space-between;font-size:16px;font-weight:800;color:#17378C;">
        <span>${isHindi ? 'कुल भुगतान राशि' : 'Total Paid'}: &#8377;${order.total_amount}</span>
      </div>

      <p style="margin:20px 0 0;font-size:12px;color:#5A6275;text-align:center;">
        ${isHindi ? `${canteenName} से ऑर्डर करने के लिए धन्यवाद!` : `Thank you for ordering from ${canteenName}!`}
      </p>
    </div>
  </div>
</div>`;

  return { subject, body, htmlBody };
}

export function extractEmailAddress(headerValue: string): string {
  const angleMatch = headerValue.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch?.[1]) return angleMatch[1].trim();
  const bareMatch = headerValue.match(/([^\s,;<>]+@[^\s,;<>]+)/);
  return bareMatch?.[1]?.trim() ?? headerValue.trim();
}

export async function getGmailProfile(accessToken: string): Promise<GmailProfile> {
  const data = await gmailFetchJson<{
    emailAddress?: string;
    messagesTotal?: number;
    threadsTotal?: number;
  }>(`${GMAIL_API_BASE}/profile`, accessToken);

  return {
    emailAddress: data.emailAddress || '',
    messagesTotal: data.messagesTotal ?? 0,
    threadsTotal: data.threadsTotal ?? 0,
  };
}

export async function listGmailMessages(
  accessToken: string,
  options: {
    folder: GmailFolderId;
    query?: string;
    maxResults?: number;
    pageToken?: string;
  }
): Promise<{ messages: GmailMessageSummary[]; nextPageToken: string | null }> {
  const params = new URLSearchParams();
  params.set('maxResults', String(Math.max(1, Math.min(25, options.maxResults ?? 20))));

  if (options.folder !== 'ALL') {
    params.append('labelIds', options.folder);
  }
  const trimmedQ = (options.query ?? '').trim();
  if (trimmedQ) {
    params.set('q', trimmedQ);
  }
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const listData = await gmailFetchJson<{
    messages?: Array<{ id: string; threadId: string }>;
    nextPageToken?: string;
  }>(`${GMAIL_API_BASE}/messages?${params.toString()}`, accessToken);

  const refs = listData.messages ?? [];
  if (refs.length === 0) {
    return { messages: [], nextPageToken: listData.nextPageToken ?? null };
  }

  const metaParams = new URLSearchParams();
  metaParams.set('format', 'metadata');
  metaParams.append('metadataHeaders', 'Subject');
  metaParams.append('metadataHeaders', 'From');
  metaParams.append('metadataHeaders', 'To');
  metaParams.append('metadataHeaders', 'Date');
  const metaQuery = metaParams.toString();

  const detailed = await Promise.all(
    refs.map((ref) =>
      gmailFetchJson<RawGmailMessage>(
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}?${metaQuery}`,
        accessToken
      ).catch(() => null)
    )
  );

  const messages = detailed
    .filter((entry): entry is RawGmailMessage => entry !== null)
    .map(mapSummary);

  return {
    messages,
    nextPageToken: listData.nextPageToken ?? null,
  };
}

export async function getGmailMessageDetail(
  accessToken: string,
  messageId: string
): Promise<GmailMessageDetail> {
  const raw = await gmailFetchJson<RawGmailMessage>(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=full`,
    accessToken
  );

  const summary = mapSummary(raw);
  const headers = raw.payload?.headers;
  const { bodyText, attachments } = extractBodyAndAttachments(raw.payload);

  return {
    ...summary,
    cc: getHeaderValue(headers, 'Cc'),
    messageIdHeader: getHeaderValue(headers, 'Message-ID'),
    bodyText: bodyText || summary.snippet,
    attachments,
  };
}

export async function sendGmailMessage(
  accessToken: string,
  payload: GmailSendPayload
): Promise<{ id: string; threadId: string }> {
  const raw = buildRawMimeMessage(payload);
  const bodyObj: { raw: string; threadId?: string } = { raw };
  if (payload.threadId) {
    bodyObj.threadId = payload.threadId;
  }

  const data = await gmailFetchJson<{ id: string; threadId?: string }>(
    `${GMAIL_API_BASE}/messages/send`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(bodyObj),
    }
  );

  return { id: data.id, threadId: data.threadId || data.id };
}

export async function createGmailDraft(
  accessToken: string,
  payload: GmailSendPayload
): Promise<{ id: string }> {
  const raw = buildRawMimeMessage(payload);
  const messageObj: { raw: string; threadId?: string } = { raw };
  if (payload.threadId) {
    messageObj.threadId = payload.threadId;
  }

  const data = await gmailFetchJson<{ id: string }>(`${GMAIL_API_BASE}/drafts`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ message: messageObj }),
  });

  return { id: data.id };
}

export async function setGmailMessageReadState(
  accessToken: string,
  messageId: string,
  markAsRead: boolean
): Promise<void> {
  await gmailFetchJson(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/modify`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(
        markAsRead ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] }
      ),
    }
  );
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  await gmailFetchJson(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/trash`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}
