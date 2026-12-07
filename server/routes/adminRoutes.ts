// Admin server endpoints: Firebase ID-token-protected WebP image upload and resizing for menu dishes.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { fetchCallerFirestoreRole } from '../paymentStore.ts';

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
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }
    next();
  },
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
  async (req: Request, res: Response) => {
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
  }
);
