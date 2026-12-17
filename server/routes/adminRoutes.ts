// Admin server endpoints: Firebase ID-token-protected WebP image upload and resizing for menu dishes.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { asyncHandler } from '../asyncHandler.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import {
  bulkSyncServerMenuAvailability,
  setServerMenuItemAvailability,
  type ServerMenuItemType,
} from '../menuAvailabilityStore.ts';
import { isMailerConfigured } from '../mailer.ts';
import { fetchCallerFirestoreRole } from '../paymentStore.ts';
import { getWorkspaceSettings, saveWorkspaceSettings } from '../wasteStore.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

const menuImagesDir = path.resolve(process.cwd(), 'public', 'images', 'menu');
fs.mkdirSync(menuImagesDir, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('invalid_image_type'));
      return;
    }
    cb(null, true);
  },
});

export const adminRouter = Router();

adminRouter.post(
  '/menu/upload-image',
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
    upload.single('image')(req, res, (err: unknown) => {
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
      if (!metadata.format || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
        res.status(400).json({ error: 'invalid_image_type' });
        return;
      }

      const filename = `menu-${Date.now()}-${randomBytes(4).toString('hex')}.webp`;
      const targetPath = path.resolve(menuImagesDir, filename);
      if (!targetPath.startsWith(menuImagesDir + path.sep)) {
        res.status(400).json({ error: 'invalid_image_path' });
        return;
      }

      const pipeline = sharp(req.file.buffer).rotate().resize(800, 600, { fit: 'cover' });
      let webpBuffer = await pipeline.clone().webp({ quality: 82 }).toBuffer();
      for (const quality of [74, 66, 58]) {
        if (webpBuffer.length <= 100 * 1024) break;
        webpBuffer = await pipeline.clone().webp({ quality }).toBuffer();
      }
      await fs.promises.writeFile(targetPath, webpBuffer);

      res.status(201).json({ image_path: `/images/menu/${filename}` });
    } catch {
      res.status(400).json({ error: 'invalid_image_type' });
    }
  })
);

// Admin or Staff updates a menu item's Out-of-Stock state in the server-side checkout availability store.
adminRouter.put(
  '/menu/:itemId/availability',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin' && role !== 'staff') {
      res.status(403).json({ error: 'admin_or_staff_only' });
      return;
    }

    const itemId = req.params.itemId;
    if (!SAFE_ID_RE.test(itemId)) {
      res.status(400).json({ error: 'invalid_item_id' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || typeof body.outOfStock !== 'boolean') {
      res.status(400).json({ error: 'invalid_availability_payload' });
      return;
    }

    const itemType: ServerMenuItemType | undefined =
      body.itemType === 'made_to_order' || body.itemType === 'ready_to_serve'
        ? body.itemType
        : undefined;
    const prepTimeMinutes =
      typeof body.prepTimeMinutes === 'number' && Number.isFinite(body.prepTimeMinutes)
        ? Math.max(0, Math.min(180, Math.round(body.prepTimeMinutes)))
        : undefined;

    const updated = setServerMenuItemAvailability({
      itemId,
      outOfStock: body.outOfStock,
      isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      nameEn: typeof body.nameEn === 'string' ? body.nameEn : undefined,
      nameHi: typeof body.nameHi === 'string' ? body.nameHi : undefined,
      itemType,
      prepTimeMinutes,
      updatedBy: req.firebaseUser?.uid || 'admin',
    });

    res.json({ ok: true, item: updated });
  })
);

// Admin or Staff bulk-syncs live menu items' stock status & prep times into the server checkout validation store.
adminRouter.post(
  '/menu/sync-availability',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin' && role !== 'staff') {
      res.status(403).json({ error: 'admin_or_staff_only' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    const normalized: Array<{
      itemId: string;
      nameEn: string;
      nameHi: string;
      itemType: ServerMenuItemType;
      prepTimeMinutes: number;
      outOfStock: boolean;
      isActive: boolean;
    }> = [];

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const itemId = typeof obj.itemId === 'string' ? obj.itemId.trim() : '';
      if (!SAFE_ID_RE.test(itemId)) continue;
      const itemType: ServerMenuItemType =
        obj.itemType === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
      const prepTimeMinutes =
        typeof obj.prepTimeMinutes === 'number' && Number.isFinite(obj.prepTimeMinutes)
          ? Math.max(0, Math.min(180, Math.round(obj.prepTimeMinutes)))
          : 0;
      normalized.push({
        itemId,
        nameEn: typeof obj.nameEn === 'string' ? obj.nameEn.trim().slice(0, 100) : '',
        nameHi: typeof obj.nameHi === 'string' ? obj.nameHi.trim().slice(0, 100) : '',
        itemType,
        prepTimeMinutes,
        outOfStock: Boolean(obj.outOfStock),
        isActive: obj.isActive !== false,
      });
    }

    const count = bulkSyncServerMenuAvailability(normalized, req.firebaseUser?.uid || 'admin');
    res.json({ ok: true, synced: count });
  })
);

// Admin-only non-secret Workspace settings (linked spreadsheet ID/title/URL, auto-sync & Gmail auto-confirmation flags).
adminRouter.get(
  '/workspace-settings',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    res.json({
      settings: getWorkspaceSettings(),
      emailConfigured: isMailerConfigured(),
    });
  })
);

adminRouter.put(
  '/workspace-settings',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const updates: Parameters<typeof saveWorkspaceSettings>[0] = {};

    if (typeof body.spreadsheetId === 'string') {
      const cleaned = body.spreadsheetId.trim();
      if (cleaned && !SAFE_ID_RE.test(cleaned)) {
        res.status(400).json({ error: 'invalid_spreadsheet_id' });
        return;
      }
      updates.spreadsheetId = cleaned;
    }
    if (typeof body.spreadsheetTitle === 'string') {
      updates.spreadsheetTitle = body.spreadsheetTitle.trim().slice(0, 150);
    }
    if (typeof body.spreadsheetUrl === 'string') {
      const rawUrl = body.spreadsheetUrl.trim();
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
            res.status(400).json({ error: 'invalid_spreadsheet_url' });
            return;
          }
          updates.spreadsheetUrl = parsed.toString().slice(0, 400);
        } catch {
          res.status(400).json({ error: 'invalid_spreadsheet_url' });
          return;
        }
      } else {
        updates.spreadsheetUrl = '';
      }
    }
    if (typeof body.sheetsAutoSync === 'boolean') {
      updates.sheetsAutoSync = body.sheetsAutoSync;
    }
    if (typeof body.gmailAutoOrderEmail === 'boolean') {
      updates.gmailAutoOrderEmail = body.gmailAutoOrderEmail;
    }
    if (typeof body.gmailAutoEnabledAt === 'string') {
      const rawEnabledAt = body.gmailAutoEnabledAt.trim().slice(0, 40);
      if (rawEnabledAt && !Number.isNaN(Date.parse(rawEnabledAt))) {
        updates.gmailAutoEnabledAt = rawEnabledAt;
      }
    }
    if (typeof body.lastSheetsSyncAt === 'string') {
      updates.lastSheetsSyncAt = body.lastSheetsSyncAt.trim().slice(0, 40);
    }

    const settings = saveWorkspaceSettings(updates);
    res.json({
      ok: true,
      settings,
      emailConfigured: isMailerConfigured(),
    });
  })
);
