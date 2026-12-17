// Authenticated Direct UPI QR confirmation, Canteen Merchant Bank Account settings, QR image upload, and Admin Payment Ledger routes.

import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { db } from '../../db/database.ts';
import { asyncHandler } from '../asyncHandler.ts';
import { appendAuditLog } from '../engine/auditLogger.ts';
import { enqueueDomainEventInTx, scheduleEventBusDispatch } from '../engine/eventBus.ts';
import { extractIdempotencyKey, IdempotencyError, runAtomicWithIdempotency } from '../engine/idempotency.ts';
import { getRefundSummaryTotals, upsertOrderExecutionInTx } from '../engine/orderWorkflowService.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { buildTrackOrderUrl, isMailerConfigured, sendOrderNotificationEmail } from '../mailer.ts';
import { validateOrderItemsServerAvailability } from '../menuAvailabilityStore.ts';
import {
  fetchCallerFirestoreRole,
  getMerchantSettlementAccount,
  recordPaymentTransaction,
  saveMerchantSettlementAccount,
  updateMerchantQrImagePath,
  type PendingOrderItem,
  type PendingOrderRow,
  type PaymentTransactionRow,
} from '../paymentStore.ts';
import { claimOrderEmailDispatch, releaseOrderEmailDispatch } from '../wasteStore.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LAST4_RE = /^\d{4}$/;
const UTR_RE = /^[A-Za-z0-9_-]{6,35}$/;

const MAX_QR_BYTES = 2 * 1024 * 1024;
const ALLOWED_QR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_QR_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

const paymentQrDir = path.resolve(process.cwd(), 'public', 'images', 'payment');
fs.mkdirSync(paymentQrDir, { recursive: true });

const qrUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_QR_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_QR_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('invalid_image_type'));
      return;
    }
    cb(null, true);
  },
});

function safelyDeleteOldQrImage(qrPublicPath: string): void {
  if (!qrPublicPath || !qrPublicPath.startsWith('/images/payment/')) return;
  const filename = path.basename(qrPublicPath);
  const resolved = path.resolve(paymentQrDir, filename);
  if (!resolved.startsWith(paymentQrDir + path.sep)) return;
  void fs.promises.unlink(resolved).catch(() => {});
}

export const paymentRouter = Router();

// Returns verified Canteen UPI & bank settlement details to signed-in non-collector users.
paymentRouter.get(
  '/config',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector') {
      res.status(403).json({ error: 'forbidden_for_collector' });
      return;
    }
    const merchant = getMerchantSettlementAccount();
    const upiReady = UPI_RE.test(merchant.upi_id.trim());
    res.json({
      upiReady,
      merchant,
    });
  })
);

// Admin updates the Canteen Merchant Settlement Account details shown transparently to students at checkout & on receipts.
paymentRouter.put(
  '/merchant-account',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }

    const businessName =
      typeof body.business_name === 'string' ? body.business_name.trim().slice(0, 80) : '';
    const accountHolderName =
      typeof body.account_holder_name === 'string'
        ? body.account_holder_name.trim().slice(0, 80)
        : '';
    const bankName = typeof body.bank_name === 'string' ? body.bank_name.trim().slice(0, 80) : '';
    const branchName =
      typeof body.branch_name === 'string' ? body.branch_name.trim().slice(0, 80) : '';
    const accountType: 'current' | 'savings' =
      body.account_type === 'savings' ? 'savings' : 'current';
    const rawLast4 =
      typeof body.account_last4 === 'string' ? body.account_last4.replace(/\D/g, '').slice(-4) : '';
    const ifscCode =
      typeof body.ifsc_code === 'string' ? body.ifsc_code.trim().toUpperCase().slice(0, 11) : '';
    const upiId = typeof body.upi_id === 'string' ? body.upi_id.trim().slice(0, 96) : '';
    const supportEmail =
      typeof body.support_email === 'string'
        ? body.support_email.trim().toLowerCase().slice(0, 254)
        : '';

    if (businessName.length < 2 || accountHolderName.length < 2 || bankName.length < 2) {
      res.status(400).json({ error: 'invalid_merchant_names' });
      return;
    }
    if (!LAST4_RE.test(rawLast4)) {
      res.status(400).json({ error: 'invalid_account_last4' });
      return;
    }
    if (!IFSC_RE.test(ifscCode)) {
      res.status(400).json({ error: 'invalid_ifsc' });
      return;
    }
    if (!UPI_RE.test(upiId)) {
      res.status(400).json({ error: 'invalid_upi_id' });
      return;
    }
    if (supportEmail && !EMAIL_RE.test(supportEmail)) {
      res.status(400).json({ error: 'invalid_support_email' });
      return;
    }

    const updated = saveMerchantSettlementAccount({
      business_name: businessName,
      account_holder_name: accountHolderName,
      bank_name: bankName,
      branch_name: branchName,
      account_type: accountType,
      account_last4: rawLast4,
      ifsc_code: ifscCode,
      upi_id: upiId,
      support_email: supportEmail,
    });

    res.json({ ok: true, merchant: updated });
  })
);

// Admin uploads an optional custom Canteen UPI QR code image (re-encoded cleanly via sharp into PNG with path confinement).
paymentRouter.post(
  '/merchant-qr',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res, next) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }
    next();
  }),
  (req: Request, res: Response, next: NextFunction) => {
    qrUpload.single('qr')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'image_too_large' });
        return;
      }
      if (err instanceof Error && err.message === 'invalid_image_type') {
        res.status(400).json({ error: 'invalid_image_type' });
        return;
      }
      if (err) {
        res.status(400).json({ error: 'image_upload_failed' });
        return;
      }
      next();
    });
  },
  asyncHandler(async (req, res) => {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: 'missing_image' });
      return;
    }

    try {
      const metadata = await sharp(req.file.buffer).metadata();
      if (!metadata.format || !ALLOWED_QR_SHARP_FORMATS.has(metadata.format)) {
        res.status(400).json({ error: 'invalid_image_type' });
        return;
      }

      const filename = `canteen-qr-${Date.now()}-${randomBytes(4).toString('hex')}.png`;
      const targetPath = path.resolve(paymentQrDir, filename);
      if (!targetPath.startsWith(paymentQrDir + path.sep)) {
        res.status(400).json({ error: 'invalid_image_path' });
        return;
      }

      const cleanPng = await sharp(req.file.buffer)
        .rotate()
        .resize(720, 720, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 8 })
        .toBuffer();

      await fs.promises.writeFile(targetPath, cleanPng);
      const publicPath = `/images/payment/${filename}`;
      const { previousPath, merchant } = updateMerchantQrImagePath(publicPath);
      if (previousPath && previousPath !== publicPath) {
        safelyDeleteOldQrImage(previousPath);
      }

      res.status(201).json({ ok: true, qr_image_path: publicPath, merchant });
    } catch {
      res.status(400).json({ error: 'invalid_image_type' });
    }
  })
);

// Admin removes custom uploaded QR image (auto-generated exact-amount UPI QR remains active).
paymentRouter.delete(
  '/merchant-qr',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const { previousPath, merchant } = updateMerchantQrImagePath('');
    if (previousPath) {
      safelyDeleteOldQrImage(previousPath);
    }
    res.json({ ok: true, merchant });
  })
);

// Student confirms a Direct UPI QR payment by entering the UPI UTR / Transaction ID.
paymentRouter.post(
  '/upi/confirm',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector') {
      res.status(403).json({ error: 'forbidden_for_collector' });
      return;
    }
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};

    const pendingOrderId =
      typeof body.pendingOrderId === 'string' ? body.pendingOrderId.trim() : '';
    const rawUtr =
      typeof body.utr === 'string' ? body.utr.trim().replace(/\s+/g, '').toUpperCase() : '';
    const hasManualUtr = rawUtr.length > 0;
    const language = body.language === 'hi' ? 'hi' : 'en';

    if (!SAFE_ID_RE.test(pendingOrderId)) {
      res.status(400).json({ error: 'invalid_order_id' });
      return;
    }
    if (hasManualUtr && !UTR_RE.test(rawUtr)) {
      res.status(400).json({ error: 'invalid_upi_utr' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM pending_orders WHERE id = ?')
      .get(pendingOrderId) as PendingOrderRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'order_not_found' });
      return;
    }
    if (row.user_id !== caller.uid) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    if (row.status !== 'pending_payment' || row.payment_status === 'paid') {
      res.status(409).json({ error: 'already_processed' });
      return;
    }

    let items: PendingOrderItem[] = [];
    try {
      const parsed = JSON.parse(row.items_json);
      if (Array.isArray(parsed)) items = parsed as PendingOrderItem[];
    } catch {
      items = [];
    }

    // Re-validate server-side item availability before confirming UPI payment.
    const serverCheck = validateOrderItemsServerAvailability(items);
    if (!serverCheck.ok) {
      res.status(409).json({
        error: 'items_unavailable',
        unavailableItems: serverCheck.unavailableItems,
      });
      return;
    }

    const merchant = getMerchantSettlementAccount();
    if (!UPI_RE.test(merchant.upi_id.trim())) {
      res.status(409).json({ error: 'merchant_upi_not_configured' });
      return;
    }

    const nowIso = new Date().toISOString();
    const targetEmail = (row.notify_email || caller.email || '').trim().toLowerCase();
    const effectiveRef = hasManualUtr
      ? rawUtr
      : `UPI-${row.order_number}-${randomBytes(3).toString('hex').toUpperCase()}`;

    let idempotencyKey: string | null = null;
    try {
      idempotencyKey = extractIdempotencyKey(req);
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    let outcome;
    try {
      outcome = runAtomicWithIdempotency<Record<string, unknown>>({
        rawKey: idempotencyKey,
        scope: `upi_confirm:${row.id}`,
        actorUid: caller.uid,
        payload: { pendingOrderId: row.id, utr: hasManualUtr ? rawUtr : 'direct_upi' },
        executeInTx: () => {
          if (hasManualUtr) {
            const duplicateTx = db
              .prepare(
                `SELECT id FROM payment_transactions WHERE payment_ref = ? AND status = 'verified' LIMIT 1`
              )
              .get(effectiveRef);
            if (duplicateTx) {
              return { status: 409, body: { error: 'utr_already_used' } };
            }
          }

          const updateRes = db
            .prepare(
              `UPDATE pending_orders
               SET status = 'received',
                   payment_status = 'paid',
                   payment_method = 'upi',
                   payment_ref = ?,
                   notify_email = CASE WHEN notify_email = '' THEN ? ELSE notify_email END,
                   updated_at = ?
               WHERE id = ? AND status = 'pending_payment' AND payment_status = 'pending'`
            )
            .run(effectiveRef, targetEmail, nowIso, row.id);

          if (updateRes.changes !== 1) {
            return { status: 409, body: { error: 'already_processed' } };
          }

          const txRecord: PaymentTransactionRow = {
            id: `tx_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
            pending_order_id: row.id,
            confirmed_order_id: '',
            order_number: row.order_number,
            user_id: row.user_id,
            customer_name: row.customer_name,
            campus_id: row.campus_id,
            amount: row.total_amount,
            currency: 'INR',
            payment_channel: 'upi',
            payment_method: 'upi',
            instrument_detail: hasManualUtr ? 'Direct UPI QR' : 'Direct UPI Instant',
            payment_ref: effectiveRef,
            status: 'verified',
            settled_to_name: merchant.account_holder_name,
            settled_to_bank: merchant.bank_name,
            settled_to_account_last4: merchant.account_last4,
            settled_to_ifsc: merchant.ifsc_code,
            settled_to_upi: merchant.upi_id,
            created_at: nowIso,
          };
          recordPaymentTransaction(txRecord);

          const { insight } = upsertOrderExecutionInTx({
            orderId: row.id,
            pendingOrderId: row.id,
            orderNumber: row.order_number,
            userId: row.user_id,
            customerName: row.customer_name,
            campusId: row.campus_id,
            notifyEmail: targetEmail || row.notify_email,
            orderType: row.order_type,
            status: 'received',
            paymentMethod: 'upi',
            paymentStatus: 'paid',
            paymentRef: effectiveRef,
            totalAmount: row.total_amount,
            orderDate: row.order_date,
            estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
            hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
            items,
            createdAt: row.created_at,
            actorUid: caller.uid,
            actorRole: role,
            actorEmail: caller.email || '',
            ipAddress: req.ip || '',
            language,
            emitEvent: false,
          });

          appendAuditLog({
            actorUid: caller.uid,
            actorRole: role,
            actorEmail: caller.email || '',
            action: 'payment.upi_confirmed',
            entityType: 'payment',
            entityId: txRecord.id,
            fromState: 'pending_payment',
            toState: 'received',
            idempotencyKey: idempotencyKey || '',
            ipAddress: req.ip || '',
            metadata: {
              pendingOrderId: row.id,
              orderNumber: row.order_number,
              utr: effectiveRef,
              autoGeneratedRef: !hasManualUtr,
              amount: row.total_amount,
              fifoPosition: insight?.fifoPosition ?? 0,
              etaMinutes: insight?.etaMinutes ?? 0,
            },
            createdAt: nowIso,
          });

          enqueueDomainEventInTx({
            eventType: 'order.payment_confirmed',
            aggregateId: row.id,
            payload: {
              orderId: row.id,
              orderNumber: row.order_number,
              orderType: row.order_type,
              customerName: row.customer_name,
              campusId: row.campus_id,
              notifyEmail: targetEmail || row.notify_email,
              paymentMethod: 'upi',
              paymentStatus: 'paid',
              paymentRef: effectiveRef,
              totalAmount: row.total_amount,
              orderDate: row.order_date,
              estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
              hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
              language,
              items,
            },
            createdAt: nowIso,
          });

          return {
            status: 200,
            body: {
              ok: true,
              paymentRef: effectiveRef,
              merchant,
              queueInsight: insight,
            },
          };
        },
      });
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    if (outcome.status !== 200) {
      res.status(outcome.status).json(outcome.body);
      return;
    }
    if (outcome.replayed) {
      res.status(outcome.status).json(outcome.body);
      return;
    }

    const emailConfigured = isMailerConfigured();
    let emailSent = false;
    if (targetEmail && emailConfigured) {
      const claimed = claimOrderEmailDispatch(row.order_number, 'received', targetEmail, 'smtp');
      if (claimed) {
        const emailRes = await sendOrderNotificationEmail({
          to: targetEmail,
          event: 'received',
          orderId: row.id,
          orderNumber: row.order_number,
          orderType: row.order_type,
          customerName: row.customer_name,
          campusId: row.campus_id,
          paymentMethod: 'upi',
          paymentStatus: 'paid',
          paymentRef: effectiveRef,
          settledToLabel: `${merchant.account_holder_name} (${merchant.bank_name} •••• ${merchant.account_last4})`,
          totalAmount: row.total_amount,
          orderDate: row.order_date,
          estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
          hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
          language,
          trackOrderUrl: buildTrackOrderUrl(row.order_number),
          items: items.map((line) => ({
            name: language === 'hi' ? line.name_hi : line.name_en,
            quantity: line.quantity,
            unitPrice: line.unit_price,
            itemType: line.item_type,
            prepTimeMinutes: line.prep_time_minutes,
          })),
        }).catch(() => ({ sent: false }));
        emailSent = emailRes.sent;
        if (!emailSent) {
          releaseOrderEmailDispatch(row.order_number, 'received');
        }
      } else {
        emailSent = true;
      }
    }
    scheduleEventBusDispatch();

    res.json({
      ok: true,
      paymentRef: effectiveRef,
      merchant,
      queueInsight: outcome.body.queueInsight ?? null,
      delivery: {
        emailSent,
        emailConfigured,
      },
    });
  })
);

// Admin payment ledger & settlement totals.
paymentRouter.get(
  '/transactions',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const transactions = db
      .prepare(
        `SELECT * FROM payment_transactions
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .all() as PaymentTransactionRow[];

    const pendingCountRow = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total
         FROM pending_orders
         WHERE status = 'pending_payment'`
      )
      .get() as { count: number; total: number } | undefined;

    let upiTotal = 0;
    let upiCount = 0;
    let counterTotal = 0;
    let counterCount = 0;

    for (const tx of transactions) {
      if (tx.status !== 'verified') continue;
      if (tx.payment_channel === 'upi') {
        upiTotal += Number(tx.amount);
        upiCount += 1;
      } else {
        counterTotal += Number(tx.amount);
        counterCount += 1;
      }
    }

    const refundTotals = getRefundSummaryTotals();
    const totalVerifiedAmount = Math.round((upiTotal + counterTotal) * 100) / 100;
    const netVerifiedAmount = Math.max(
      0,
      Math.round((totalVerifiedAmount - refundTotals.refundedTotal) * 100) / 100
    );

    const enrichedTransactions = transactions.map((tx) => {
      const refRow = refundTotals.refundByOrderNumber[tx.order_number];
      return {
        ...tx,
        refund_ref: refRow?.refund_ref ?? null,
        refund_amount: refRow ? refRow.refund_amount : 0,
        refund_status: refRow?.status ?? null,
      };
    });

    res.json({
      transactions: enrichedTransactions,
      summary: {
        upiTotal: Math.round(upiTotal * 100) / 100,
        upiCount,
        counterTotal: Math.round(counterTotal * 100) / 100,
        counterCount,
        totalVerifiedAmount,
        pendingCount: Number(pendingCountRow?.count ?? 0),
        pendingAmount: Math.round(Number(pendingCountRow?.total ?? 0) * 100) / 100,
        refundedTotal: refundTotals.refundedTotal,
        refundedCount: refundTotals.refundedCount,
        netVerifiedAmount,
      },
      merchant: getMerchantSettlementAccount(),
    });
  })
);
