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
  isSmsConfigured,
  normalizePhoneE164,
  sendWastePickupPhoneAlert,
  type CollectorPhoneDispatchSummary,
} from '../smsNotifier.ts';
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
  getCanteenThresholdSummary,
  getStaffCanteenAssignment,
  getTodayIsoDate,
  getWasteCollectorByUid,
  getWasteRecordById,
  linkUnrequestedFoodWasteLogsToRequest,
  listAllCanteenThresholds,
  listAvailableWasteRequests,
  listCanteens,
  listCollectorAcceptedRequests,
  listCollectorCompletedRequests,
  listDailyFoodWasteLogs,
  listDishwashingWaterLogs,
  listRecentTrayReturns,
  listStaffByCanteen,
  listStaffWasteRecords,
  listStudentTrayReturns,
  listWasteCollectors,
  listWasteNotifications,
  logDailyFoodWaste,
  logDishwashingWater,
  markAllWasteNotificationsRead,
  markWasteNotificationRead,
  queryAdminWasteRecords,
  recordStudentTrayReturn,
  recordWasteCollectionEntry,
  setStaffCanteenAssignment,
  updateAvailableWasteRequest,
  updateCanteenThresholdKg,
  updateCollectorTaskStatus,
  updateWasteCollectorById,
  upsertWasteCollector,
  type FoodWasteLogSource,
  type TrayLeftoverLevel,
  type WasteCategory,
  type WasteNotificationEvent,
  type WasteRecordRow,
  type WasteRequestStatus,
  type WasteUnit,
  type WaterWashMethod,
} from '../wasteStore.ts';

interface WasteAuthedRequest extends AuthenticatedRequest {
  callerRole?: AppUserRole;
}

const VALID_WASTE_TYPES = new Set<WasteCategory>(['solid', 'liquid', 'compostable', 'recyclable']);
const VALID_UNITS = new Set<WasteUnit>(['kg', 'liters']);
const VALID_LEFTOVER_LEVELS = new Set<TrayLeftoverLevel>(['none', 'light', 'moderate', 'heavy']);
const VALID_WASH_METHODS = new Set<WaterWashMethod>(['eco_rinse', 'standard_wash', 'recycled_greywater']);
const VALID_FOOD_WASTE_SOURCES = new Set<FoodWasteLogSource>(['returned_trays', 'kitchen_prep', 'unsold_food']);
const VALID_STATUSES = new Set<WasteRequestStatus>([
  'available',
  'accepted',
  'on_the_way',
  'collected',
  'composting',
  'delivered_to_garden',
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

async function notifyAllActiveCollectorsOfPublishedRequest(
  record: WasteRecordRow
): Promise<CollectorPhoneDispatchSummary> {
  const activeCollectors = listWasteCollectors(true);
  const configured = isSmsConfigured();
  if (activeCollectors.length === 0) {
    return {
      configured,
      totalCollectors: 0,
      totalWithPhone: 0,
      sentCount: 0,
      failedCount: 0,
    };
  }

  const qtyLabel = `${record.quantity} ${record.unit}`;
  const typeLabel = formatWasteTypeLabel(record.waste_type);
  const scheduleLabel = formatScheduleLabel(record);
  const title = `New Waste Pickup Available (${record.request_code})`;
  const message = `${record.canteen_name} needs ${qtyLabel} of ${typeLabel} collected from ${record.pickup_location} (${scheduleLabel}). Open Available Requests to accept.`;

  let totalWithPhone = 0;
  let sentCount = 0;
  let failedCount = 0;

  await Promise.allSettled(
    activeCollectors.map(async (collector) => {
      const e164 = normalizePhoneE164(collector.phone || '');
      if (e164) totalWithPhone += 1;

      const [emailRes, smsRes] = await Promise.all([
        collector.email && EMAIL_RE.test(collector.email)
          ? sendWasteNotificationEmail({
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
            }).catch(() => ({ sent: false }))
          : Promise.resolve({ sent: false }),
        sendWastePickupPhoneAlert({
          to: collector.phone || '',
          collectorName: collector.name,
          requestCode: record.request_code,
          canteenName: record.canteen_name,
          wasteType: typeLabel,
          quantityLabel: qtyLabel,
          pickupLocation: record.pickup_location,
          scheduleLabel,
          instructions: record.collection_instructions || record.description,
        }),
      ]);

      if (smsRes.sent) {
        sentCount += 1;
      } else if (e164 && configured) {
        failedCount += 1;
      }

      createWasteNotification({
        recipientRole: 'waste_collector',
        recipientUid: collector.user_id,
        recipientEmail: collector.email,
        wasteRecordId: record.id,
        eventType: 'request_published',
        title,
        message,
        emailSent: emailRes.sent,
        smsSent: smsRes.sent,
        smsTarget: smsRes.target,
        smsError: smsRes.error,
      });
    })
  );

  return {
    configured,
    totalCollectors: activeCollectors.length,
    totalWithPhone,
    sentCount,
    failedCount,
  };
}

async function notifyCanteenStaffForRecord(params: {
  record: WasteRecordRow;
  eventType: Extract<
    WasteNotificationEvent,
    | 'request_accepted'
    | 'request_collected'
    | 'request_composting'
    | 'request_garden_delivered'
    | 'request_completed'
  >;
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

// First-line gate on EVERY /api/waste/* endpoint: verifies Firebase token AND blocks students and unverified staff.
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
  if (role === 'staff_unverified') {
    res.status(403).json({ error: 'staff_verification_pending' });
    return;
  }
  req.callerRole = role;
  next();
}

function requireWasteRoles(...allowed: Array<'admin' | 'staff' | 'waste_collector'>) {
  return (req: WasteAuthedRequest, res: Response, next: NextFunction): void => {
    const role = req.callerRole;
    if (!role || role === 'student' || role === 'staff_unverified' || !allowed.includes(role)) {
      res.status(403).json({ error: 'forbidden_role' });
      return;
    }
    next();
  };
}

export const wasteRouter = Router();

// Public non-PII campus canteen / waste-area list so Collector signup shows the same areas as Admin/Staff.
wasteRouter.get('/canteens/public', (_req: Request, res: Response) => {
  const canteens = listCanteens(true).map((c) => ({
    id: c.id,
    name: c.name,
    location: c.location,
    is_active: c.is_active,
    created_at: c.created_at,
  }));
  res.json({ canteens });
});

wasteRouter.use(requireFirebaseVerifiedUser);

// --- Step 4: Student Tray & Leftovers Return (Verified Student / Staff / Admin) ---

wasteRouter.get(
  '/student/tray-returns',
  asyncHandler<WasteAuthedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'student' && role !== 'admin' && role !== 'staff') {
      res.status(403).json({ error: 'forbidden_role' });
      return;
    }
    const returns = listStudentTrayReturns(req.firebaseUser!.uid, 100);
    res.json({ returns });
  })
);

wasteRouter.post(
  '/student/tray-returns',
  asyncHandler<WasteAuthedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'student' && role !== 'admin' && role !== 'staff') {
      res.status(403).json({ error: 'forbidden_role' });
      return;
    }
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber.trim().slice(0, 40) : '';
    const leftoverLevel =
      typeof body.leftoverLevel === 'string' ? (body.leftoverLevel.trim() as TrayLeftoverLevel) : null;
    const canteenId =
      typeof body.canteenId === 'string' && SAFE_ID_RE.test(body.canteenId.trim())
        ? body.canteenId.trim()
        : 'canteen_main';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';

    if (!SAFE_ID_RE.test(orderId) || !orderNumber) {
      res.status(400).json({ error: 'invalid_order_id' });
      return;
    }
    if (!leftoverLevel || !VALID_LEFTOVER_LEVELS.has(leftoverLevel)) {
      res.status(400).json({ error: 'invalid_leftover_level' });
      return;
    }

    const trayReturn = recordStudentTrayReturn({
      orderId,
      orderNumber,
      studentUid: caller.uid,
      studentName: caller.name || caller.email || 'Student',
      canteenId,
      leftoverLevel,
      notes,
    });

    res.status(201).json({ ok: true, trayReturn });
  })
);

wasteRouter.use(asyncHandler<WasteAuthedRequest>(requireWasteSystemAccess));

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
    const rawLocation =
      typeof body.pickupLocation === 'string' ? body.pickupLocation.trim().slice(0, 140) : '';
    const pickupLocation = rawLocation.length >= 2 ? rawLocation : canteen.location || canteen.name;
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

    const linkedLogsCount =
      body.linkUnrequestedLogs === true
        ? linkUnrequestedFoodWasteLogsToRequest(canteen.id, record.id)
        : 0;

    // Notify Admin AND broadcast to all active Waste Collectors (in-app, email, and phone SMS)
    const adminEmail = resolveAdminAlertEmail();
    const qtyLabel = `${record.quantity} ${record.unit}`;
    const typeLabel = formatWasteTypeLabel(record.waste_type);
    const notifTitle = `New Waste Pickup Request from ${record.canteen_name}`;
    const notifMsg = `${record.staff_name} published ${qtyLabel} of ${typeLabel} at ${record.pickup_location} (${record.request_code}).`;

    const [emailRes, phoneDispatch] = await Promise.all([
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

    res.status(201).json({
      ok: true,
      record,
      phoneDispatch,
      linkedLogsCount,
      threshold: getCanteenThresholdSummary(canteen),
    });
  })
);

// --- Step 5 & 6: Staff Water Usage, Daily Food Waste Log & Threshold Check ---

wasteRouter.get(
  '/staff/sustainability',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const assignment = getStaffCanteenAssignment(req.firebaseUser!.uid) ?? null;
    if (!assignment) {
      res.json({
        assignment: null,
        threshold: null,
        waterLogs: [],
        foodWasteLogs: [],
        trayReturns: listRecentTrayReturns(undefined, 25),
      });
      return;
    }

    const canteen = getCanteenById(assignment.canteen_id);
    const threshold = canteen ? getCanteenThresholdSummary(canteen) : null;
    const waterLogs = listDishwashingWaterLogs(assignment.canteen_id, 60);
    const foodWasteLogs = listDailyFoodWasteLogs(assignment.canteen_id, 60);
    const trayReturns = listRecentTrayReturns(undefined, 25);

    res.json({
      assignment,
      threshold,
      waterLogs,
      foodWasteLogs,
      trayReturns,
    });
  }
);

wasteRouter.post(
  '/staff/water-logs',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const requestedCanteenId =
      typeof body.canteenId === 'string' && SAFE_ID_RE.test(body.canteenId.trim())
        ? body.canteenId.trim()
        : '';

    const assignment = getStaffCanteenAssignment(caller.uid);
    const targetCanteenId =
      req.callerRole === 'admin' && requestedCanteenId
        ? requestedCanteenId
        : assignment?.canteen_id || '';

    if (!targetCanteenId) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const canteen = getCanteenById(targetCanteenId);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const traysWashed = Number(body.traysWashed ?? 0);
    const waterLiters = Number(body.waterLiters);
    const washMethod =
      typeof body.washMethod === 'string' ? (body.washMethod.trim() as WaterWashMethod) : null;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
    const rawDate = typeof body.logDate === 'string' ? body.logDate.trim() : '';
    const logDate = ISO_DATE_RE.test(rawDate) ? rawDate : getTodayIsoDate();

    if (!Number.isFinite(traysWashed) || traysWashed < 0 || traysWashed > 10000) {
      res.status(400).json({ error: 'invalid_trays_washed' });
      return;
    }
    if (!Number.isFinite(waterLiters) || waterLiters <= 0 || waterLiters > 50000) {
      res.status(400).json({ error: 'invalid_water_liters' });
      return;
    }
    if (!washMethod || !VALID_WASH_METHODS.has(washMethod)) {
      res.status(400).json({ error: 'invalid_wash_method' });
      return;
    }

    const log = logDishwashingWater({
      canteen,
      staffUid: caller.uid,
      staffName: assignment?.staff_name || caller.name || caller.email || 'Canteen Staff',
      traysWashed,
      waterLiters,
      washMethod,
      notes,
      logDate,
    });

    res.status(201).json({ ok: true, log });
  }
);

wasteRouter.post(
  '/staff/food-waste-logs',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const requestedCanteenId =
      typeof body.canteenId === 'string' && SAFE_ID_RE.test(body.canteenId.trim())
        ? body.canteenId.trim()
        : '';

    const assignment = getStaffCanteenAssignment(caller.uid);
    const targetCanteenId =
      req.callerRole === 'admin' && requestedCanteenId
        ? requestedCanteenId
        : assignment?.canteen_id || '';

    if (!targetCanteenId) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const canteen = getCanteenById(targetCanteenId);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const source =
      typeof body.source === 'string' ? (body.source.trim() as FoodWasteLogSource) : 'returned_trays';
    const wasteType =
      typeof body.wasteType === 'string' ? (body.wasteType.trim() as WasteCategory) : 'compostable';
    const weightKg = Number(body.weightKg);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
    const rawDate = typeof body.logDate === 'string' ? body.logDate.trim() : '';
    const logDate = ISO_DATE_RE.test(rawDate) ? rawDate : getTodayIsoDate();

    if (!VALID_FOOD_WASTE_SOURCES.has(source)) {
      res.status(400).json({ error: 'invalid_waste_source' });
      return;
    }
    if (!VALID_WASTE_TYPES.has(wasteType)) {
      res.status(400).json({ error: 'invalid_waste_type' });
      return;
    }
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 5000) {
      res.status(400).json({ error: 'invalid_weight_kg' });
      return;
    }

    const result = logDailyFoodWaste({
      canteen,
      staffUid: caller.uid,
      staffName: assignment?.staff_name || caller.name || caller.email || 'Canteen Staff',
      source,
      wasteType,
      weightKg,
      notes,
      logDate,
    });

    if (result.newlyMet) {
      const title = `Waste Threshold Met at ${canteen.name}`;
      const message = `${result.threshold.accumulated_kg} kg logged (limit ${result.threshold.threshold_kg} kg). Please publish a waste pickup request.`;
      createWasteNotification({
        recipientRole: 'admin',
        recipientUid: '',
        recipientEmail: resolveAdminAlertEmail(),
        wasteRecordId: result.log.id,
        eventType: 'threshold_met',
        title,
        message,
        emailSent: false,
      });
      const boundStaff = listStaffByCanteen(canteen.id);
      for (const s of boundStaff) {
        createWasteNotification({
          recipientRole: 'staff',
          recipientUid: s.staff_uid,
          recipientEmail: s.staff_email,
          wasteRecordId: result.log.id,
          eventType: 'threshold_met',
          title,
          message,
          emailSent: false,
        });
      }
    }

    res.status(201).json({
      ok: true,
      log: result.log,
      threshold: result.threshold,
      newlyMet: result.newlyMet,
    });
  }
);

wasteRouter.patch(
  '/threshold',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const requestedCanteenId =
      typeof body.canteenId === 'string' && SAFE_ID_RE.test(body.canteenId.trim())
        ? body.canteenId.trim()
        : '';

    const assignment = getStaffCanteenAssignment(caller.uid);
    const targetCanteenId =
      req.callerRole === 'admin' && requestedCanteenId
        ? requestedCanteenId
        : assignment?.canteen_id || '';

    if (!targetCanteenId) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const canteen = getCanteenById(targetCanteenId);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const thresholdKg = Number(body.thresholdKg);
    if (!Number.isFinite(thresholdKg) || thresholdKg < 1 || thresholdKg > 1000) {
      res.status(400).json({ error: 'invalid_threshold_kg' });
      return;
    }

    const updatedBy = caller.name || caller.email || (req.callerRole === 'admin' ? 'Admin' : 'Staff');
    const threshold = updateCanteenThresholdKg(canteen, thresholdKg, updatedBy);
    res.json({ ok: true, threshold });
  }
);

wasteRouter.patch(
  '/staff/records/:id',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const caller = req.firebaseUser!;
    const assignment = getStaffCanteenAssignment(caller.uid);
    if (!assignment) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const existing = getWasteRecordById(id);
    if (!existing) {
      res.status(404).json({ error: 'record_not_found' });
      return;
    }
    if (existing.canteen_id !== assignment.canteen_id) {
      res.status(403).json({ error: 'canteen_scope_forbidden' });
      return;
    }

    const canteen = getCanteenById(assignment.canteen_id);
    if (!canteen || canteen.is_active !== 1) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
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
    const rawPickupDate = typeof body.pickupDate === 'string' ? body.pickupDate.trim() : '';
    const pickupDate = ISO_DATE_RE.test(rawPickupDate) ? rawPickupDate : existing.pickup_date || getTodayIsoDate();
    const rawTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : '';
    const scheduledTime = rawTime === '' ? '' : TIME_RE.test(rawTime) ? rawTime : existing.scheduled_time;
    const rawPhoto = typeof body.photoPath === 'string' ? body.photoPath.trim() : '';
    const photoPath = rawPhoto === '' ? '' : SAFE_WASTE_PHOTO_RE.test(rawPhoto) ? rawPhoto : null;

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
      res.status(result.reason === 'not_found' ? 404 : 409).json({
        error: result.reason === 'not_found' ? 'record_not_found' : 'cannot_edit_non_available',
      });
      return;
    }

    res.json({ ok: true, record: result.record });
  }
);

wasteRouter.post(
  '/staff/records/:id/cancel',
  requireWasteRoles('staff', 'admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const caller = req.firebaseUser!;
    const assignment = getStaffCanteenAssignment(caller.uid);
    if (!assignment) {
      res.status(400).json({ error: 'canteen_not_assigned' });
      return;
    }

    const existing = getWasteRecordById(id);
    if (!existing) {
      res.status(404).json({ error: 'record_not_found' });
      return;
    }
    if (existing.canteen_id !== assignment.canteen_id) {
      res.status(403).json({ error: 'canteen_scope_forbidden' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const cancelledBy =
      typeof body.cancelledBy === 'string' && body.cancelledBy.trim().length > 0
        ? body.cancelledBy.trim().slice(0, 80)
        : assignment.staff_name || caller.name || 'Canteen Staff';

    const result = cancelAvailableWasteRequest(id, cancelledBy);
    if (!result.ok) {
      res.status(result.reason === 'not_found' ? 404 : 409).json({
        error: result.reason === 'not_found' ? 'record_not_found' : 'cannot_cancel_non_available',
      });
      return;
    }

    res.json({ ok: true, record: result.record });
  }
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
    const canteens = listCanteens(true);
    res.json({
      collector,
      canteens,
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

    const rawPhone = isEditMode ? incomingPhone : incomingPhone || existing?.phone || '';
    const finalPhone = rawPhone ? normalizePhoneE164(rawPhone) || rawPhone : '';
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
    body.status === 'accepted' ||
    body.status === 'on_the_way' ||
    body.status === 'collected' ||
    body.status === 'composting' ||
    body.status === 'delivered_to_garden'
      ? body.status
      : null;
  if (!nextStatus) {
    res.status(400).json({ error: 'invalid_status' });
    return;
  }

  // Enforce clean forward composting lifecycle
  if (
    (existing.status === 'collected' &&
      nextStatus !== 'collected' &&
      nextStatus !== 'composting' &&
      nextStatus !== 'delivered_to_garden') ||
    (existing.status === 'composting' &&
      nextStatus !== 'composting' &&
      nextStatus !== 'delivered_to_garden') ||
    (existing.status === 'delivered_to_garden' && nextStatus !== 'delivered_to_garden')
  ) {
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
  }

  const remarks =
    typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 500) : existing.collector_remarks;
  const rawPhoto = typeof body.completionPhotoPath === 'string' ? body.completionPhotoPath.trim() : '';
  const completionPhotoPath = SAFE_WASTE_PHOTO_RE.test(rawPhoto)
    ? rawPhoto
    : existing.completion_photo_path;
  const gardenLocation =
    typeof body.gardenLocation === 'string' ? body.gardenLocation.trim().slice(0, 140) : '';

  const updated = updateCollectorTaskStatus({
    recordId: id,
    collectorUid: req.firebaseUser!.uid,
    status: nextStatus,
    collectedQuantity,
    remarks,
    completionPhotoPath,
    gardenLocation,
  });

  if (!updated) {
    res.status(404).json({ error: 'record_not_found' });
    return;
  }

  // Notify Admin & Canteen Staff on key collection, composting, and garden delivery transitions
  if (
    (nextStatus === 'collected' && existing.status !== 'collected') ||
    (nextStatus === 'composting' && existing.status !== 'composting') ||
    (nextStatus === 'delivered_to_garden' && existing.status !== 'delivered_to_garden')
  ) {
    const qtyLabel = `${updated.collected_quantity ?? updated.quantity} ${updated.unit}`;
    const typeLabel = formatWasteTypeLabel(updated.waste_type);
    const adminEmail = resolveAdminAlertEmail();

    const eventMap: Record<
      'collected' | 'composting' | 'delivered_to_garden',
      { eventType: 'request_collected' | 'request_composting' | 'request_garden_delivered'; title: string; message: string }
    > = {
      collected: {
        eventType: 'request_collected',
        title: `Wet Waste Collected (${updated.request_code})`,
        message: `${updated.collector_name || 'Eco Collector'} collected ${typeLabel} (${qtyLabel} est.) from ${updated.canteen_name}. Admin or Staff can log weight/details while composting proceeds.`,
      },
      composting: {
        eventType: 'request_composting',
        title: `Waste Processing into Compost (${updated.request_code})`,
        message: `${updated.collector_name || 'Eco Collector'} started processing ${qtyLabel} of ${typeLabel} from ${updated.canteen_name} into organic compost.`,
      },
      delivered_to_garden: {
        eventType: 'request_garden_delivered',
        title: `Compost Delivered to Campus Garden (${updated.request_code})`,
        message: `${updated.collector_name || 'Eco Collector'} delivered compost from ${updated.canteen_name} (${updated.request_code}) to ${updated.garden_location || 'Campus Organic Garden'}.`,
      },
    };

    const meta = eventMap[nextStatus];
    const [emailRes] = await Promise.all([
      sendWasteNotificationEmail({
        to: adminEmail,
        recipientName: 'MEALO Admin',
        title: meta.title,
        message: meta.message,
        requestCode: updated.request_code,
        canteenName: updated.canteen_name,
        wasteType: typeLabel,
        quantityLabel: qtyLabel,
        pickupLocation: updated.pickup_location,
        scheduleLabel: formatScheduleLabel(updated),
        portalPath: '/admin',
      }).catch(() => ({ sent: false })),
      notifyCanteenStaffForRecord({
        record: updated,
        eventType: meta.eventType,
        title: meta.title,
        message: meta.message,
      }),
    ]);

    createWasteNotification({
      recipientRole: 'admin',
      recipientUid: '',
      recipientEmail: adminEmail,
      wasteRecordId: updated.id,
      eventType: meta.eventType,
      title: meta.title,
      message: meta.message,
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

    const linkedLogsCount =
      body.linkUnrequestedLogs === true
        ? linkUnrequestedFoodWasteLogsToRequest(canteen.id, record.id)
        : 0;

    // Notify ALL active registered Waste Collectors immediately (in-app, email & phone SMS)
    const phoneDispatch = await notifyAllActiveCollectorsOfPublishedRequest(record);

    res.status(201).json({
      ok: true,
      record,
      phoneDispatch,
      linkedLogsCount,
      threshold: getCanteenThresholdSummary(canteen),
    });
  })
);

// --- Step 8: Admin Sustainability Overview & Water/Waste Recording ---

wasteRouter.get(
  '/admin/sustainability',
  requireWasteRoles('admin'),
  (_req: WasteAuthedRequest, res: Response) => {
    const waterLogs = listDishwashingWaterLogs(undefined, 100);
    const foodWasteLogs = listDailyFoodWasteLogs(undefined, 100);
    const trayReturns = listRecentTrayReturns(undefined, 60);
    const thresholds = listAllCanteenThresholds();
    res.json({
      waterLogs,
      foodWasteLogs,
      trayReturns,
      thresholds,
    });
  }
);

wasteRouter.post(
  '/admin/water-logs',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const canteenId = typeof body.canteenId === 'string' ? body.canteenId.trim() : '';
    if (!SAFE_ID_RE.test(canteenId)) {
      res.status(400).json({ error: 'invalid_canteen_id' });
      return;
    }
    const canteen = getCanteenById(canteenId);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const traysWashed = Number(body.traysWashed ?? 0);
    const waterLiters = Number(body.waterLiters);
    const washMethod =
      typeof body.washMethod === 'string' ? (body.washMethod.trim() as WaterWashMethod) : null;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
    const rawDate = typeof body.logDate === 'string' ? body.logDate.trim() : '';
    const logDate = ISO_DATE_RE.test(rawDate) ? rawDate : getTodayIsoDate();

    if (!Number.isFinite(traysWashed) || traysWashed < 0 || traysWashed > 10000) {
      res.status(400).json({ error: 'invalid_trays_washed' });
      return;
    }
    if (!Number.isFinite(waterLiters) || waterLiters <= 0 || waterLiters > 50000) {
      res.status(400).json({ error: 'invalid_water_liters' });
      return;
    }
    if (!washMethod || !VALID_WASH_METHODS.has(washMethod)) {
      res.status(400).json({ error: 'invalid_wash_method' });
      return;
    }

    const log = logDishwashingWater({
      canteen,
      staffUid: caller.uid,
      staffName: `${caller.name || caller.email || 'Admin'} (Admin)`,
      traysWashed,
      waterLiters,
      washMethod,
      notes,
      logDate,
    });

    res.status(201).json({ ok: true, log });
  }
);

wasteRouter.post(
  '/admin/food-waste-logs',
  requireWasteRoles('admin'),
  (req: WasteAuthedRequest, res: Response) => {
    const caller = req.firebaseUser!;
    const body = (req.body as Record<string, unknown>) ?? {};
    const canteenId = typeof body.canteenId === 'string' ? body.canteenId.trim() : '';
    if (!SAFE_ID_RE.test(canteenId)) {
      res.status(400).json({ error: 'invalid_canteen_id' });
      return;
    }
    const canteen = getCanteenById(canteenId);
    if (!canteen) {
      res.status(404).json({ error: 'canteen_not_found' });
      return;
    }

    const source =
      typeof body.source === 'string' ? (body.source.trim() as FoodWasteLogSource) : 'kitchen_prep';
    const wasteType =
      typeof body.wasteType === 'string' ? (body.wasteType.trim() as WasteCategory) : 'compostable';
    const weightKg = Number(body.weightKg);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
    const rawDate = typeof body.logDate === 'string' ? body.logDate.trim() : '';
    const logDate = ISO_DATE_RE.test(rawDate) ? rawDate : getTodayIsoDate();

    if (!VALID_FOOD_WASTE_SOURCES.has(source)) {
      res.status(400).json({ error: 'invalid_waste_source' });
      return;
    }
    if (!VALID_WASTE_TYPES.has(wasteType)) {
      res.status(400).json({ error: 'invalid_waste_type' });
      return;
    }
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 5000) {
      res.status(400).json({ error: 'invalid_weight_kg' });
      return;
    }

    const result = logDailyFoodWaste({
      canteen,
      staffUid: caller.uid,
      staffName: `${caller.name || caller.email || 'Admin'} (Admin)`,
      source,
      wasteType,
      weightKg,
      notes,
      logDate,
    });

    res.status(201).json({
      ok: true,
      log: result.log,
      threshold: result.threshold,
      newlyMet: result.newlyMet,
    });
  }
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
  if (req.callerRole === 'staff') {
    const assignment = getStaffCanteenAssignment(req.firebaseUser!.uid);
    if (!assignment || assignment.canteen_id !== existing.canteen_id) {
      res.status(403).json({ error: 'canteen_scope_forbidden' });
      return;
    }
  }
  if (
    existing.status !== 'collected' &&
    existing.status !== 'composting' &&
    existing.status !== 'delivered_to_garden'
  ) {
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

async function handleWasteCollectionEntry(req: WasteAuthedRequest, res: Response): Promise<void> {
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
  if (existing.status === 'cancelled') {
    res.status(409).json({ error: 'request_cancelled' });
    return;
  }

  const caller = req.firebaseUser!;
  if (req.callerRole === 'staff') {
    const assignment = getStaffCanteenAssignment(caller.uid);
    if (!assignment || assignment.canteen_id !== existing.canteen_id) {
      res.status(403).json({ error: 'canteen_scope_forbidden' });
      return;
    }
  }

  const body = (req.body as Record<string, unknown>) ?? {};
  const collectedQuantity = Number(body.collectedQuantity);
  if (!Number.isFinite(collectedQuantity) || collectedQuantity <= 0 || collectedQuantity > 10000) {
    res.status(400).json({ error: 'invalid_collected_quantity' });
    return;
  }

  const remarks =
    typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 500) : existing.collector_remarks;
  const rawPhoto = typeof body.completionPhotoPath === 'string' ? body.completionPhotoPath.trim() : '';
  const completionPhotoPath = SAFE_WASTE_PHOTO_RE.test(rawPhoto)
    ? rawPhoto
    : existing.completion_photo_path;
  const markCompleted = body.markCompleted !== false;
  const verifierName =
    typeof body.verifiedBy === 'string' && body.verifiedBy.trim().length > 0
      ? body.verifiedBy.trim().slice(0, 80)
      : caller.name || caller.email || (req.callerRole === 'admin' ? 'Admin' : 'Canteen Staff');

  const result = recordWasteCollectionEntry({
    recordId: id,
    collectedQuantity,
    remarks,
    completionPhotoPath,
    markCompleted,
    verifiedBy: verifierName,
  });

  if (!result.ok) {
    res.status(result.reason === 'not_found' ? 404 : 409).json({ error: result.reason });
    return;
  }

  const updated = result.record;
  if (updated.status === 'completed' && existing.status !== 'completed') {
    const qtyLabel = `${updated.collected_quantity ?? updated.quantity} ${updated.unit}`;
    const typeLabel = formatWasteTypeLabel(updated.waste_type);
    const title = `Waste Collection Completed (${updated.request_code})`;
    const message = `${verifierName} entered ${qtyLabel} of ${typeLabel} for ${updated.canteen_name} and marked the collection Completed.`;

    await notifyCanteenStaffForRecord({
      record: updated,
      eventType: 'request_completed',
      title,
      message,
    });

    if (req.callerRole === 'staff') {
      const adminEmail = resolveAdminAlertEmail();
      const emailRes = await sendWasteNotificationEmail({
        to: adminEmail,
        recipientName: 'MEALO Admin',
        title,
        message,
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
        eventType: 'request_completed',
        title,
        message,
        emailSent: emailRes.sent,
      });
    }
  }

  res.json({ ok: true, record: updated });
}

wasteRouter.post(
  '/records/:id/entry',
  requireWasteRoles('admin', 'staff'),
  asyncHandler<WasteAuthedRequest>(handleWasteCollectionEntry)
);

wasteRouter.post(
  '/admin/records/:id/complete',
  requireWasteRoles('admin', 'staff'),
  asyncHandler<WasteAuthedRequest>(handleAdminCompleteRecord)
);

wasteRouter.post(
  '/admin/records/:id/verify',
  requireWasteRoles('admin', 'staff'),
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
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : '';
    const phone = rawPhone ? normalizePhoneE164(rawPhone) || rawPhone : '';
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
