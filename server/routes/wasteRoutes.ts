// Role-protected Waste Management REST API: strict backend RBAC, Admin open-publish workflow, concurrency-safe collector self-acceptance, and multi-role notifications.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { asyncHandler } from '../asyncHandler.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { sendWasteNotificationEmail } from '../mailer.ts';
import {
  fetchCallerFirestoreRole,
  getMerchantSettlementAccount,
  type AppUserRole,
} from '../paymentStore.ts';
import {
  buildWasteRecordsCsv,
  cancelAvailableWasteRequest,
  claimAvailableWasteRequest,
  completeCollectedWasteRecord,
  computeAdminWasteAnalytics,
  createCanteen,
  createWasteCollectionRequest,
  createWasteNotification,
  getCanteenById,
  getStaffCanteenAssignment,
  getTodayIsoDate,
  getWasteCollectorByUid,
  getWasteRecordById,
  listAvailableWasteRequests,
  listCanteens,
  listCollectorAcceptedRequests,
  listCollectorCompletedRequests,
  listStaffByCanteen,
  listStaffWasteRecords,
  listWasteCollectors,
  listWasteNotifications,
  markAllWasteNotificationsRead,
  markWasteNotificationRead,
  queryAdminWasteRecords,
  setStaffCanteenAssignment,
  updateAvailableWasteRequest,
  updateCollectorTaskStatus,
  updateWasteCollectorById,
  upsertWasteCollector,
  type WasteCategory,
  type WasteRecordRow,
  type WasteRequestStatus,
  type WasteUnit,
} from '../wasteStore.ts';

interface WasteAuthedRequest extends AuthenticatedRequest {
  callerRole?: AppUserRole;
}

const VALID_WASTE_TYPES = new Set<WasteCategory>(['solid', 'liquid', 'compostable', 'recyclable']);
const VALID_UNITS = new Set<WasteUnit>(['kg', 'liters']);
const VALID_STATUSES = new Set<WasteRequestStatus>([
  'available',
  'accepted',
  'on_the_way',
  'collected',
  'completed',
  'cancelled',
]);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_WASTE_PHOTO_RE = /^\/images\/waste\/[a-zA-Z0-9._-]+\.webp$/;

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

const wasteImgDir = path.resolve(process.cwd(), 'public', 'images', 'waste');
fs.mkdirSync(wasteImgDir, { recursive: true });

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('invalid_image_type'));
      return;
    }
    cb(null, true);
  },
});

function formatWasteTypeLabel(wasteType: WasteCategory): string {
  switch (wasteType) {
    case 'solid':
      return 'Solid Waste';
    case 'liquid':
      return 'Liquid Waste';
    case 'compostable':
      return 'Compostable Waste';
    case 'recyclable':
      return 'Recyclable Waste';
  }
}

function formatScheduleLabel(record: WasteRecordRow): string {
  if (record.pickup_date && record.scheduled_time) {
    return `${record.pickup_date} at ${record.scheduled_time}`;
  }
  return record.pickup_date || record.record_date;
}

function resolveAdminAlertEmail(): string {
  const envEmail = process.env.ADMIN_ALERT_EMAIL?.trim().toLowerCase() || '';
  if (envEmail && EMAIL_RE.test(envEmail)) return envEmail;

  const merchant = getMerchantSettlementAccount();
  const supportEmail = merchant.support_email?.trim().toLowerCase() || '';
  if (supportEmail && supportEmail !== 'canteen@campus.edu' && EMAIL_RE.test(supportEmail)) {
    return supportEmail;
  }

  return 'adityatripathi8989@gmail.com';
}

async function notifyAllActiveCollectorsOfPublishedRequest(record: WasteRecordRow): Promise<void> {
  const activeCollectors = listWasteCollectors(true);
  if (activeCollectors.length === 0) return;

  const qtyLabel = `${record.quantity} ${record.unit}`;
  const typeLabel = formatWasteTypeLabel(record.waste_type);
  const scheduleLabel = formatScheduleLabel(record);
  const title = `New Waste Pickup Available (${record.request_code})`;
  const message = `${record.canteen_name} published ${qtyLabel} of ${typeLabel} at ${record.pickup_location} (${scheduleLabel}). Open Available Waste Requests to accept.`;

  await Promise.allSettled(
    activeCollectors.map(async (collector) => {
      let emailSent = false;
      if (collector.email && EMAIL_RE.test(collector.email)) {
        const emailRes = await sendWasteNotificationEmail({
          to: collector.email,
          recipientName: collector.name,
          title,
          message,
          requestCode: record.request_code,
          canteenName: record.canteen_name,
          wasteType: typeLabel,
          quantityLabel: qtyLabel,
          pickupLocation: record.pickup_location,
          scheduleLabel,
          portalPath: '/waste_collector',
        }).catch(() => ({ sent: false }));
        emailSent = emailRes.sent;
      }

      createWasteNotification({
        recipientRole: 'waste_collector',
        recipientUid: collector.user_id,
        recipientEmail: collector.email,
        wasteRecordId: record.id,
        eventType: 'request_published',
        title,
        message,
        emailSent,
      });
    })
  );
}

async function notifyCanteenStaffForRecord(params: {
  record: WasteRecordRow;
  eventType: 'request_accepted' | 'request_completed';
  title: string;
  message: string;
}): Promise<void> {
  const { record, eventType, title, message } = params;
  const boundStaff = listStaffByCanteen(record.canteen_id);
  const recipientsMap = new Map<string, { uid: string; name: string; email: string }>();

  for (const s of boundStaff) {
    recipientsMap.set(s.staff_uid, {
      uid: s.staff_uid,
      name: s.staff_name || 'Canteen Staff',
      email: s.staff_email || '',
    });
  }

  if (record.published_by_role === 'staff' && record.staff_uid && !recipientsMap.has(record.staff_uid)) {
    recipientsMap.set(record.staff_uid, {
      uid: record.staff_uid,
      name: record.staff_name || 'Canteen Staff',
      email: record.staff_email || '',
    });
  }

  if (recipientsMap.size === 0) return;

  const qtyLabel = `${record.collected_quantity ?? record.quantity} ${record.unit}`;
  const typeLabel = formatWasteTypeLabel(record.waste_type);
  const scheduleLabel = formatScheduleLabel(record);

  await Promise.allSettled(
    Array.from(recipientsMap.values()).map(async (staff) => {
      let emailSent = false;
      if (staff.email && EMAIL_RE.test(staff.email)) {
        const emailRes = await sendWasteNotificationEmail({
          to: staff.email,
          recipientName: staff.name,
          title,
          message,
          requestCode: record.request_code,
          canteenName: record.canteen_name,
          wasteType: typeLabel,
          quantityLabel: qtyLabel,
          pickupLocation: record.pickup_location,
          scheduleLabel,
          portalPath: '/staff',
        }).catch(() => ({ sent: false }));
        emailSent = emailRes.sent;
      }

      createWasteNotification({
        recipientRole: 'staff',
        recipientUid: staff.uid,
        recipientEmail: staff.email,
        wasteRecordId: record.id,
        eventType,
        title,
        message,
        emailSent,
      });
    })
  );
}

// First-line gate on EVERY /api/waste/* endpoint: verifies Firebase token AND blocks students unconditionally.
async function requireWasteSystemAccess(
  req: WasteAuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const role = await fetchCallerFirestoreRole(req);
  if (role === 'student') {
    res.status(403).json({ error: 'students_forbidden' });
    return;
  }
  req.callerRole = role;
  next();
}

function requireWasteRoles(...allowed: Array<'admin' | 'staff' | 'waste_collector'>) {
  return (req: WasteAuthedRequest, res: Response, next: NextFunction): void => {
    const role = req.callerRole;
    if (!role || role === 'student' || !allowed.includes(role)) {
      res.status(403).json({ error: 'forbidden_role' });
      return;
    }
    next();
  };
}

export const wasteRouter = Router();

wasteRouter.use(requireFirebaseVerifiedUser, asyncHandler<WasteAuthedRequest>(requireWasteSystemAccess));

// --- Shared Canteens & Photo Upload ---

wasteRouter.get(
  '/canteens',
  requireWasteRoles('admin', 'staff', 'waste_collector'),
  (_req: WasteAuthedRequest, res: Response) => {
    res.json({ canteens: listCanteens(false) });
  }
);

wasteRouter.post(
  '/canteens',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const body = (req.body as Record<string, unknown>) ?? {};
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 140) : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'invalid_canteen_name' });
      return;
    }
    try {
      const canteen = createCanteen(name, location);
      res.status(201).json({ ok: true, canteen });
    } catch {
      res.status(409).json({ error: 'canteen_already_exists' });
    }
  }
);

wasteRouter.post(
  '/upload-photo',
  requireWasteRoles('staff', 'waste_collector', 'admin'),
  (req: Request, res: Response, next: NextFunction) => {
    photoUpload.single('photo')(req, res, (err: unknown) => {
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
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: 'missing_image' });
      return;
    }

    try {
      const metadata = await sharp(req.file.buffer).metadata();
      if (!metadata.format || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
        res.status(400).json({ error: 'invalid_image_type' });
        return;
      }

      const filename = `waste-${Date.now()}-${randomBytes(4).toString('hex')}.webp`;
      const targetPath = path.resolve(wasteImgDir, filename);
      if (!targetPath.startsWith(wasteImgDir + path.sep)) {
        res.status(400).json({ error: 'invalid_image_path' });
        return;
      }

      const webpBuffer = await sharp(req.file.buffer)
        .rotate()
        .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();

      await fs.promises.writeFile(targetPath, webpBuffer);
      res.status(201).json({ ok: true, photo_path: `/images/waste/${filename}` });
    } catch {
      res.status(400).json({ error: 'invalid_image_type' });
    }
  })
);

// --- Notifications (Role & User Scoped) ---

wasteRouter.get(
  '/notifications',
  requireWasteRoles('admin', 'staff', 'waste_collector'),
  (req: WasteAuthedRequest, res: Response) => {
    const role = req.callerRole as 'admin' | 'staff' | 'waste_collector';
    const uid = req.firebaseUser!.uid;
    const notifications = listWasteNotifications(role, uid, 40);
    const unreadCount = notifications.filter((n) => n.is_read === 0).length;
    res.json({ notifications, unreadCount });
  }
);

wasteRouter.post(
  '/notifications/:id/read',
  requireWasteRoles('admin', 'staff', 'waste_collector'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const role = req.callerRole as 'admin' | 'staff' | 'waste_collector';
    markWasteNotificationRead(id, role, req.firebaseUser!.uid);
    res.json({ ok: true });
  }
);

wasteRouter.post(
  '/notifications/read-all',
  requireWasteRoles('admin', 'staff', 'waste_collector'),
  (req: WasteAuthedRequest, res: Response) => {
    const role = req.callerRole as 'admin' | 'staff' | 'waste_collector';
    markAllWasteNotificationsRead(role, req.firebaseUser!.uid);
    res.json({ ok: true });
  }
);

// --- Canteen Staff Routes (Strictly Scoped to Staff's Assigned Canteen) ---

wasteRouter.get(
  '/staff/canteen',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const assignment = getStaffCanteenAssignment(req.firebaseUser!.uid) ?? null;
    res.json({
      assignment,
      canteens: listCanteens(false),
    });
  }
);

wasteRouter.put(
  '/staff/canteen',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const body = (req.body as Record<string, unknown>) ?? {};
    const canteenId = typeof body.canteenId === 'string' ? body.canteenId.trim() : '';
    if (!SAFE_ID_RE.test(canteenId)) {
      res.status(400).json({ error: 'invalid_canteen_id' });
      return;
    }
    const canteen = getCanteenById(canteenId);
    if (!canteen || canteen.is_active !== 1) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const caller = req.firebaseUser!;
    const isAdmin = req.callerRole === 'admin';
    const targetStaffUid =
      isAdmin && typeof body.staffUid === 'string' && SAFE_ID_RE.test(body.staffUid.trim())
        ? body.staffUid.trim()
        : caller.uid;

    // Staff can bind their own canteen once on first setup; reassignment requires Admin to preserve strict canteen privacy.
    if (!isAdmin) {
      const existing = getStaffCanteenAssignment(caller.uid);
      if (existing && existing.canteen_id !== canteen.id) {
        res.status(403).json({ error: 'canteen_reassignment_requires_admin' });
        return;
      }
    }

    const staffName =
      typeof body.staffName === 'string' && body.staffName.trim().length > 0
        ? body.staffName.trim().slice(0, 80)
        : caller.name || caller.email || 'Canteen Staff';
    const staffEmail =
      typeof body.staffEmail === 'string' && EMAIL_RE.test(body.staffEmail.trim())
        ? body.staffEmail.trim().toLowerCase()
        : (caller.email || '').toLowerCase();

    const assignment = setStaffCanteenAssignment({
      staffUid: targetStaffUid,
      staffName,
      staffEmail,
      canteen,
      assignedBy: isAdmin ? caller.uid : 'self_initial',
    });

    res.json({ ok: true, assignment });
  }
);

wasteRouter.get(
  '/staff/records',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const assignment = getStaffCanteenAssignment(req.firebaseUser!.uid) ?? null;
    if (!assignment) {
      res.json({
        assignment: null,
        canteens: listCanteens(false),
        records: [],
      });
      return;
    }

    const records = listStaffWasteRecords(assignment.canteen_id, 150);
    res.json({
      assignment,
      canteens: listCanteens(false),
      records,
    });
  }
);

wasteRouter.post(
  '/staff/records',
  requireWasteRoles('staff', 'admin'),
  asyncHandler<WasteAuthedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const assignment = getStaffCanteenAssignment(caller.uid);
    if (!assignment) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const canteen = getCanteenById(assignment.canteen_id);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const wasteType = typeof body.wasteType === 'string' ? (body.wasteType.trim() as WasteCategory) : null;
    const unit = typeof body.unit === 'string' ? (body.unit.trim() as WasteUnit) : null;
    const quantity = Number(body.quantity);
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const collectionInstructions =
      typeof body.collectionInstructions === 'string'
        ? body.collectionInstructions.trim().slice(0, 500)
        : '';
    const pickupLocation =
      typeof body.pickupLocation === 'string' ? body.pickupLocation.trim().slice(0, 140) : '';
    const rawPickupDate = typeof body.pickupDate === 'string' ? body.pickupDate.trim() : '';
    const pickupDate = ISO_DATE_RE.test(rawPickupDate) ? rawPickupDate : getTodayIsoDate();
    const rawTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : '';
    const scheduledTime = TIME_RE.test(rawTime) ? rawTime : '';
    const rawPhoto = typeof body.photoPath === 'string' ? body.photoPath.trim() : '';
    const photoPath = SAFE_WASTE_PHOTO_RE.test(rawPhoto) ? rawPhoto : '';
    const staffName =
      typeof body.staffName === 'string' && body.staffName.trim().length > 0
        ? body.staffName.trim().slice(0, 80)
        : assignment.staff_name || caller.name || 'Canteen Staff';

    if (!wasteType || !VALID_WASTE_TYPES.has(wasteType)) {
      res.status(400).json({ error: 'invalid_waste_type' });
      return;
    }
    if (!unit || !VALID_UNITS.has(unit)) {
      res.status(400).json({ error: 'invalid_unit' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) {
      res.status(400).json({ error: 'invalid_quantity' });
      return;
    }
    if (pickupLocation.length < 2) {
      res.status(400).json({ error: 'invalid_pickup_location' });
      return;
    }

    const record = createWasteCollectionRequest({
      canteen,
      staffUid: caller.uid,
      staffName,
      staffEmail: (caller.email || '').trim().toLowerCase(),
      publishedByRole: 'staff',
      wasteType,
      quantity,
      unit,
      description,
      collectionInstructions,
      pickupLocation,
      pickupDate,
      scheduledTime,
      staffPhotoPath: photoPath,
    });

    // Notify Admin AND broadcast to all active Waste Collectors
    const adminEmail = resolveAdminAlertEmail();
    const qtyLabel = `${record.quantity} ${record.unit}`;
    const typeLabel = formatWasteTypeLabel(record.waste_type);
    const notifTitle = `New Waste Pickup Request from ${record.canteen_name}`;
    const notifMsg = `${record.staff_name} published ${qtyLabel} of ${typeLabel} at ${record.pickup_location} (${record.request_code}).`;

    const [emailRes] = await Promise.all([
      sendWasteNotificationEmail({
        to: adminEmail,
        recipientName: 'MEALO Admin',
        title: notifTitle,
        message: notifMsg,
        requestCode: record.request_code,
        canteenName: record.canteen_name,
        wasteType: typeLabel,
        quantityLabel: qtyLabel,
        pickupLocation: record.pickup_location,
        scheduleLabel: formatScheduleLabel(record),
        portalPath: '/admin',
      }).catch(() => ({ sent: false })),
      notifyAllActiveCollectorsOfPublishedRequest(record),
    ]);

    createWasteNotification({
      recipientRole: 'admin',
      recipientUid: '',
      recipientEmail: adminEmail,
      wasteRecordId: record.id,
      eventType: 'request_submitted',
      title: notifTitle,
      message: notifMsg,
      emailSent: emailRes.sent,
    });

    res.status(201).json({ ok: true, record });
  })
);

// --- Waste Collector Routes (Open Available Requests + Own Accepted & Completed Requests) ---

wasteRouter.get(
  '/collector/tasks',
  requireWasteRoles('waste_collector'),
  (req: WasteAuthedRequest, res: Response) => {
    const uid = req.firebaseUser!.uid;
    const collector = getWasteCollectorByUid(uid) ?? null;
    const availableRequests =
      collector && collector.is_active === 0 ? [] : listAvailableWasteRequests(150);
    const acceptedRequests = listCollectorAcceptedRequests(uid, 150);
    const completedRequests = listCollectorCompletedRequests(uid, 150);
    res.json({
      collector,
      availableRequests,
      acceptedRequests,
      completedRequests,
    });
  }
);

wasteRouter.post(
  '/collector/profile',
  requireWasteRoles('waste_collector'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const existing = getWasteCollectorByUid(caller.uid);
    const isEditMode = body.mode === 'edit';

    const incomingName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const incomingPhone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : '';
    const incomingZone = typeof body.zone === 'string' ? body.zone.trim().slice(0, 80) : '';

    const finalName =
      incomingName.length >= 2
        ? incomingName
        : existing?.name || caller.name || (caller.email ? caller.email.split('@')[0] : 'Waste Collector');
    const finalEmail = (caller.email || existing?.email || '').trim().toLowerCase().slice(0, 254);
    if (!finalEmail || !EMAIL_RE.test(finalEmail)) {
      res.status(400).json({ error: 'invalid_collector_email' });
      return;
    }

    const finalPhone = isEditMode ? incomingPhone : incomingPhone || existing?.phone || '';
    const finalZone = isEditMode ? incomingZone : incomingZone || existing?.zone || '';

    // Respect admin deactivation if the collector already exists; new self-signups start active.
    const finalIsActive = existing ? existing.is_active === 1 : true;

    const collector = upsertWasteCollector({
      userId: caller.uid,
      name: finalName,
      email: finalEmail,
      phone: finalPhone,
      zone: finalZone,
      isActive: finalIsActive,
    });

    res.status(existing ? 200 : 201).json({ ok: true, collector });
  }
);

async function handleCollectorAcceptRequest(req: WasteAuthedRequest, res: Response): Promise<void> {
  const id = req.params.id;
  if (!SAFE_ID_RE.test(id)) {
    res.status(400).json({ error: 'invalid_id' });
    return;
  }

  const caller = req.firebaseUser!;
  let collector = getWasteCollectorByUid(caller.uid);
  if (!collector) {
    const email = (caller.email || '').trim().toLowerCase().slice(0, 254);
    const fallbackName = caller.name || (email ? email.split('@')[0] : 'Waste Collector');
    collector = upsertWasteCollector({
      userId: caller.uid,
      name: fallbackName,
      email,
      phone: '',
      zone: '',
      isActive: true,
    });
  }

  if (collector.is_active !== 1) {
    res.status(403).json({ error: 'collector_inactive' });
    return;
  }

  // Concurrency-safe atomic DB transaction: guarantees only ONE collector can claim this request.
  const claimResult = claimAvailableWasteRequest(id, collector);
  if (!claimResult.ok) {
    if (claimResult.reason === 'not_found') {
      res.status(404).json({ error: 'record_not_found' });
      return;
    }
    if (claimResult.reason === 'already_accepted') {
      res.status(409).json({ error: 'request_already_accepted' });
      return;
    }
    res.status(409).json({ error: 'request_not_available' });
    return;
  }

  const updated = claimResult.record;
  const qtyLabel = `${updated.quantity} ${updated.unit}`;
  const typeLabel = formatWasteTypeLabel(updated.waste_type);
  const scheduleLabel = formatScheduleLabel(updated);
  const contactPart = collector.phone ? ` (${collector.phone})` : '';

  const acceptTitle = `Waste Request Accepted (${updated.request_code})`;
  const acceptMsg = `${collector.name}${contactPart} accepted pickup of ${qtyLabel} (${typeLabel}) from ${updated.canteen_name} at ${updated.pickup_location}.`;

  // Notify Admin AND Canteen Staff about the acceptance
  const adminEmail = resolveAdminAlertEmail();
  const [adminEmailRes] = await Promise.all([
    sendWasteNotificationEmail({
      to: adminEmail,
      recipientName: 'MEALO Admin',
      title: acceptTitle,
      message: acceptMsg,
      requestCode: updated.request_code,
      canteenName: updated.canteen_name,
      wasteType: typeLabel,
      quantityLabel: qtyLabel,
      pickupLocation: updated.pickup_location,
      scheduleLabel,
      portalPath: '/admin',
    }).catch(() => ({ sent: false })),
    notifyCanteenStaffForRecord({
      record: updated,
      eventType: 'request_accepted',
      title: acceptTitle,
      message: acceptMsg,
    }),
  ]);

  createWasteNotification({
    recipientRole: 'admin',
    recipientUid: '',
    recipientEmail: adminEmail,
    wasteRecordId: updated.id,
    eventType: 'request_accepted',
    title: acceptTitle,
    message: acceptMsg,
    emailSent: adminEmailRes.sent,
  });

  res.json({ ok: true, request: updated, task: updated });
}

wasteRouter.post(
  '/collector/requests/:id/accept',
  requireWasteRoles('waste_collector'),
  asyncHandler<WasteAuthedRequest>(handleCollectorAcceptRequest)
);

wasteRouter.post(
  '/collector/tasks/:id/accept',
  requireWasteRoles('waste_collector'),
  asyncHandler<WasteAuthedRequest>(handleCollectorAcceptRequest)
);

async function handleCollectorStatusUpdate(req: WasteAuthedRequest, res: Response): Promise<void> {
  const id = req.params.id;
  if (!SAFE_ID_RE.test(id)) {
    res.status(400).json({ error: 'invalid_id' });
    return;
  }

  const existing = getWasteRecordById(id);
  if (!existing) {
    res.status(404).json({ error: 'record_not_found' });
    return;
  }
  if (existing.collector_uid !== req.firebaseUser!.uid) {
    res.status(403).json({ error: 'task_not_assigned_to_you' });
    return;
  }
  if (existing.status === 'completed' || existing.status === 'cancelled' || existing.status === 'available') {
    res.status(409).json({ error: 'task_locked' });
    return;
  }

  const body = (req.body as Record<string, unknown>) ?? {};
  const nextStatus =
    body.status === 'accepted' || body.status === 'on_the_way' || body.status === 'collected'
      ? body.status
      : null;
  if (!nextStatus) {
    res.status(400).json({ error: 'invalid_status' });
    return;
  }

  // Enforce clean forward workflow (allow accepted -> on_the_way/collected, on_the_way -> collected)
  if (existing.status === 'collected' && nextStatus !== 'collected') {
    res.status(409).json({ error: 'invalid_status_transition' });
    return;
  }

  let collectedQuantity: number | null | undefined;
  if (
    body.collectedQuantity !== undefined &&
    body.collectedQuantity !== null &&
    body.collectedQuantity !== ''
  ) {
    const parsed = Number(body.collectedQuantity);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10000) {
      res.status(400).json({ error: 'invalid_collected_quantity' });
      return;
    }
    collectedQuantity = parsed;
  } else if (nextStatus === 'collected') {
    collectedQuantity = existing.quantity;
  }

  const remarks =
    typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 500) : existing.collector_remarks;
  const rawPhoto = typeof body.completionPhotoPath === 'string' ? body.completionPhotoPath.trim() : '';
  const completionPhotoPath = SAFE_WASTE_PHOTO_RE.test(rawPhoto)
    ? rawPhoto
    : existing.completion_photo_path;

  const updated = updateCollectorTaskStatus({
    recordId: id,
    collectorUid: req.firebaseUser!.uid,
    status: nextStatus,
    collectedQuantity,
    remarks,
    completionPhotoPath,
  });

  if (!updated) {
    res.status(404).json({ error: 'record_not_found' });
    return;
  }

  // When marked collected, notify Admin (in-app + email) so Admin can review proof and mark Completed
  if (nextStatus === 'collected' && existing.status !== 'collected') {
    const qtyLabel = `${updated.collected_quantity ?? updated.quantity} ${updated.unit}`;
    const typeLabel = formatWasteTypeLabel(updated.waste_type);
    const adminEmail = resolveAdminAlertEmail();
    const adminTitle = `Waste Collected — Ready for Completion (${updated.request_code})`;
    const adminMsg = `${updated.collector_name || 'Waste Collector'} collected ${qtyLabel} of ${typeLabel} from ${updated.canteen_name}. Review proof photo and mark as Completed.`;

    const emailRes = await sendWasteNotificationEmail({
      to: adminEmail,
      recipientName: 'MEALO Admin',
      title: adminTitle,
      message: adminMsg,
      requestCode: updated.request_code,
      canteenName: updated.canteen_name,
      wasteType: typeLabel,
      quantityLabel: qtyLabel,
      pickupLocation: updated.pickup_location,
      scheduleLabel: formatScheduleLabel(updated),
      portalPath: '/admin',
    }).catch(() => ({ sent: false }));

    createWasteNotification({
      recipientRole: 'admin',
      recipientUid: '',
      recipientEmail: adminEmail,
      wasteRecordId: updated.id,
      eventType: 'request_collected',
      title: adminTitle,
      message: adminMsg,
      emailSent: emailRes.sent,
    });
  }

  res.json({ ok: true, request: updated, task: updated });
}

wasteRouter.post(
  '/collector/requests/:id/status',
  requireWasteRoles('waste_collector'),
  asyncHandler<WasteAuthedRequest>(handleCollectorStatusUpdate)
);

wasteRouter.post(
  '/collector/tasks/:id/status',
  requireWasteRoles('waste_collector'),
  asyncHandler<WasteAuthedRequest>(handleCollectorStatusUpdate)
);

// --- Admin Routes (Publish Open Requests, Edit/Cancel Available, Monitor & Mark Completed, CSV Export) ---

wasteRouter.get(
  '/admin/dashboard',
  requireWasteRoles('admin'),
  (_req: WasteAuthedRequest, res: Response) => {
    const analytics = computeAdminWasteAnalytics();
    const canteens = listCanteens(true);
    const collectors = listWasteCollectors(false);
    res.json({ analytics, canteens, collectors });
  }
);

function parseRecordFilters(queryObj: Request['query']) {
  const canteenId =
    typeof queryObj.canteenId === 'string' && SAFE_ID_RE.test(queryObj.canteenId.trim())
      ? queryObj.canteenId.trim()
      : '';
  const rawType = typeof queryObj.wasteType === 'string' ? queryObj.wasteType.trim() : '';
  const wasteType: WasteCategory | '' = VALID_WASTE_TYPES.has(rawType as WasteCategory)
    ? (rawType as WasteCategory)
    : '';
  const collectorId =
    typeof queryObj.collectorId === 'string' && SAFE_ID_RE.test(queryObj.collectorId.trim())
      ? queryObj.collectorId.trim()
      : '';
  const rawStatus = typeof queryObj.status === 'string' ? queryObj.status.trim() : '';
  const status: WasteRequestStatus | '' = VALID_STATUSES.has(rawStatus as WasteRequestStatus)
    ? (rawStatus as WasteRequestStatus)
    : '';
  const rawPeriod = typeof queryObj.period === 'string' ? queryObj.period.trim() : 'all';
  const period: 'daily' | 'weekly' | 'monthly' | 'all' =
    rawPeriod === 'daily' || rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'all';
  const rawDate = typeof queryObj.date === 'string' ? queryObj.date.trim() : '';
  const date = ISO_DATE_RE.test(rawDate) ? rawDate : '';
  const search = typeof queryObj.search === 'string' ? queryObj.search.trim().slice(0, 100) : '';

  return { canteenId, wasteType, collectorId, status, period, date, search };
}

wasteRouter.get(
  '/admin/records',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const filters = parseRecordFilters(req.query);
    const records = queryAdminWasteRecords(filters, 400);
    res.json({ records });
  }
);

// Publish a new open Waste Collection Request (status = 'available'; NO manual collector assignment allowed)
wasteRouter.post(
  '/admin/records',
  requireWasteRoles('admin'),
  asyncHandler<WasteAuthedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};

    // Strictly forbid manual collector assignment per self-acceptance workflow
    if (typeof body.collectorId === 'string' && body.collectorId.trim().length > 0) {
      res.status(403).json({ error: 'manual_assignment_disabled' });
      return;
    }

    const canteenId = typeof body.canteenId === 'string' ? body.canteenId.trim() : '';
    const wasteType =
      typeof body.wasteType === 'string' ? (body.wasteType.trim() as WasteCategory) : null;
    const unit = typeof body.unit === 'string' ? (body.unit.trim() as WasteUnit) : null;
    const quantity = Number(body.quantity);
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const collectionInstructions =
      typeof body.collectionInstructions === 'string'
        ? body.collectionInstructions.trim().slice(0, 500)
        : '';
    const rawLocation =
      typeof body.pickupLocation === 'string' ? body.pickupLocation.trim().slice(0, 140) : '';
    const pickupDate = typeof body.pickupDate === 'string' ? body.pickupDate.trim() : '';
    const scheduledTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : '';
    const rawPhoto = typeof body.photoPath === 'string' ? body.photoPath.trim() : '';
    const photoPath = SAFE_WASTE_PHOTO_RE.test(rawPhoto) ? rawPhoto : '';
    const adminName =
      typeof body.adminName === 'string' && body.adminName.trim().length > 0
        ? body.adminName.trim().slice(0, 80)
        : caller.name || caller.email || 'Admin';

    if (!SAFE_ID_RE.test(canteenId)) {
      res.status(400).json({ error: 'invalid_canteen_id' });
      return;
    }
    const canteen = getCanteenById(canteenId);
    if (!canteen || canteen.is_active !== 1) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    if (!wasteType || !VALID_WASTE_TYPES.has(wasteType)) {
      res.status(400).json({ error: 'invalid_waste_type' });
      return;
    }
    if (!unit || !VALID_UNITS.has(unit)) {
      res.status(400).json({ error: 'invalid_unit' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) {
      res.status(400).json({ error: 'invalid_quantity' });
      return;
    }
    if (!ISO_DATE_RE.test(pickupDate) || !TIME_RE.test(scheduledTime)) {
      res.status(400).json({ error: 'invalid_pickup_schedule' });
      return;
    }

    const pickupLocation = rawLocation.length >= 2 ? rawLocation : canteen.location || canteen.name;

    const record = createWasteCollectionRequest({
      canteen,
      staffUid: caller.uid,
      staffName: `${adminName} (Admin)`,
      staffEmail: (caller.email || '').trim().toLowerCase(),
      publishedByRole: 'admin',
      wasteType,
      quantity,
      unit,
      description,
      collectionInstructions,
      pickupLocation,
      pickupDate,
      scheduledTime,
      staffPhotoPath: photoPath,
    });

    // Notify ALL active registered Waste Collectors immediately
    await notifyAllActiveCollectorsOfPublishedRequest(record);

    res.status(201).json({ ok: true, record });
  })
);

// Edit an Available (unaccepted) Waste Request
wasteRouter.patch(
  '/admin/records/:id',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    if (typeof body.collectorId === 'string' && body.collectorId.trim().length > 0) {
      res.status(403).json({ error: 'manual_assignment_disabled' });
      return;
    }

    const canteenId = typeof body.canteenId === 'string' ? body.canteenId.trim() : '';
    const wasteType =
      typeof body.wasteType === 'string' ? (body.wasteType.trim() as WasteCategory) : null;
    const unit = typeof body.unit === 'string' ? (body.unit.trim() as WasteUnit) : null;
    const quantity = Number(body.quantity);
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const collectionInstructions =
      typeof body.collectionInstructions === 'string'
        ? body.collectionInstructions.trim().slice(0, 500)
        : '';
    const pickupLocation =
      typeof body.pickupLocation === 'string' ? body.pickupLocation.trim().slice(0, 140) : '';
    const pickupDate = typeof body.pickupDate === 'string' ? body.pickupDate.trim() : '';
    const scheduledTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : '';
    const rawPhoto = typeof body.photoPath === 'string' ? body.photoPath.trim() : '';
    const photoPath = rawPhoto === '' ? '' : SAFE_WASTE_PHOTO_RE.test(rawPhoto) ? rawPhoto : null;

    if (!SAFE_ID_RE.test(canteenId)) {
      res.status(400).json({ error: 'invalid_canteen_id' });
      return;
    }
    const canteen = getCanteenById(canteenId);
    if (!canteen || canteen.is_active !== 1) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }
    if (!wasteType || !VALID_WASTE_TYPES.has(wasteType)) {
      res.status(400).json({ error: 'invalid_waste_type' });
      return;
    }
    if (!unit || !VALID_UNITS.has(unit)) {
      res.status(400).json({ error: 'invalid_unit' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) {
      res.status(400).json({ error: 'invalid_quantity' });
      return;
    }
    if (pickupLocation.length < 2) {
      res.status(400).json({ error: 'invalid_pickup_location' });
      return;
    }
    if (!ISO_DATE_RE.test(pickupDate) || !TIME_RE.test(scheduledTime)) {
      res.status(400).json({ error: 'invalid_pickup_schedule' });
      return;
    }
    if (photoPath === null) {
      res.status(400).json({ error: 'invalid_photo_path' });
      return;
    }

    const result = updateAvailableWasteRequest(id, {
      canteen,
      wasteType,
      quantity,
      unit,
      pickupLocation,
      pickupDate,
      scheduledTime,
      description,
      collectionInstructions,
      staffPhotoPath: photoPath,
    });

    if (!result.ok) {
      if (result.reason === 'not_found') {
        res.status(404).json({ error: 'record_not_found' });
        return;
      }
      res.status(409).json({ error: 'cannot_edit_non_available' });
      return;
    }

    res.json({ ok: true, record: result.record });
  }
);

// Cancel an Available (unaccepted) Waste Request
wasteRouter.post(
  '/admin/records/:id/cancel',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const cancelledBy =
      typeof body.cancelledBy === 'string' && body.cancelledBy.trim().length > 0
        ? body.cancelledBy.trim().slice(0, 80)
        : req.firebaseUser!.name || req.firebaseUser!.email || 'Admin';

    const result = cancelAvailableWasteRequest(id, cancelledBy);
    if (!result.ok) {
      if (result.reason === 'not_found') {
        res.status(404).json({ error: 'record_not_found' });
        return;
      }
      res.status(409).json({ error: 'cannot_cancel_non_available' });
      return;
    }

    res.json({ ok: true, record: result.record });
  }
);

// Explicitly disable legacy manual assignment endpoint
wasteRouter.post(
  '/admin/records/:id/assign',
  requireWasteRoles('admin'),
  (_req: WasteAuthedRequest, res: Response) => {
    res.status(403).json({ error: 'manual_assignment_disabled' });
  }
);

async function handleAdminCompleteRecord(req: WasteAuthedRequest, res: Response): Promise<void> {
  const id = req.params.id;
  if (!SAFE_ID_RE.test(id)) {
    res.status(400).json({ error: 'invalid_id' });
    return;
  }

  const existing = getWasteRecordById(id);
  if (!existing) {
    res.status(404).json({ error: 'record_not_found' });
    return;
  }
  if (existing.status !== 'collected') {
    res.status(409).json({ error: 'must_be_collected_first' });
    return;
  }

  const body = (req.body as Record<string, unknown>) ?? {};
  const verifierName =
    typeof body.verifiedBy === 'string' && body.verifiedBy.trim().length > 0
      ? body.verifiedBy.trim().slice(0, 80)
      : req.firebaseUser!.name || req.firebaseUser!.email || 'Admin';

  const updated = completeCollectedWasteRecord(id, verifierName);
  if (!updated) {
    res.status(409).json({ error: 'must_be_collected_first' });
    return;
  }

  const qtyLabel = `${updated.collected_quantity ?? updated.quantity} ${updated.unit}`;
  const typeLabel = formatWasteTypeLabel(updated.waste_type);
  const title = `Waste Collection Completed (${updated.request_code})`;
  const message = `${verifierName} reviewed proof and marked pickup of ${qtyLabel} (${typeLabel}) at ${updated.canteen_name} as Completed.`;

  await notifyCanteenStaffForRecord({
    record: updated,
    eventType: 'request_completed',
    title,
    message,
  });

  res.json({ ok: true, record: updated });
}

wasteRouter.post(
  '/admin/records/:id/complete',
  requireWasteRoles('admin'),
  asyncHandler<WasteAuthedRequest>(handleAdminCompleteRecord)
);

wasteRouter.post(
  '/admin/records/:id/verify',
  requireWasteRoles('admin'),
  asyncHandler<WasteAuthedRequest>(handleAdminCompleteRecord)
);

wasteRouter.get(
  '/admin/reports/csv',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const filters = parseRecordFilters(req.query);
    const records = queryAdminWasteRecords(filters, 2000);
    const csv = buildWasteRecordsCsv(records);
    const filename = `mealo-waste-report-${filters.date || filters.period || 'all'}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
);

// --- Admin Waste Collector Management ---

wasteRouter.get(
  '/admin/collectors',
  requireWasteRoles('admin'),
  (_req: WasteAuthedRequest, res: Response) => {
    res.json({ collectors: listWasteCollectors(false) });
  }
);

wasteRouter.post(
  '/admin/collectors',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const body = (req.body as Record<string, unknown>) ?? {};
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : '';
    const zone = typeof body.zone === 'string' ? body.zone.trim().slice(0, 80) : '';
    const isActive = body.isActive !== false;

    if (!SAFE_ID_RE.test(userId) || name.length < 2 || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'invalid_collector_fields' });
      return;
    }

    const collector = upsertWasteCollector({
      userId,
      name,
      email,
      phone,
      zone,
      isActive,
    });

    res.status(201).json({ ok: true, collector });
  }
);

wasteRouter.patch(
  '/admin/collectors/:id',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    const body = (req.body as Record<string, unknown>) ?? {};
    const updates: { name?: string; phone?: string; zone?: string; is_active?: boolean } = {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2) {
      updates.name = body.name.trim().slice(0, 80);
    }
    if (typeof body.phone === 'string') {
      updates.phone = body.phone.trim().slice(0, 24);
    }
    if (typeof body.zone === 'string') {
      updates.zone = body.zone.trim().slice(0, 80);
    }
    if (typeof body.is_active === 'boolean') {
      updates.is_active = body.is_active;
    }

    const updated = updateWasteCollectorById(id, updates);
    if (!updated) {
      res.status(404).json({ error: 'collector_not_found' });
      return;
    }
    res.json({ ok: true, collector: updated });
  }
);
