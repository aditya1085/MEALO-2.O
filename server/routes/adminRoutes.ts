// AI-assisted draft - reviewed by team
// Admin API endpoints: date-filtered dashboard reports, menu CRUD, user role updates, and CSV exports.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { db } from '../../db/database.ts';
import { createRequireAuth, requireRole, type AuthenticatedRequest, type UserRole } from '../auth.ts';
import { findPublicUserById } from './authRoutes.ts';

interface MenuItemRow {
  id: number;
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path: string | null;
  is_available: number;
  is_active: number;
}

interface PublicUserRow {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  preferred_language: 'en' | 'hi';
}

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ROLES: UserRole[] = ['student', 'staff', 'admin'];
const SAFE_IMAGE_PATH_RE = /^\/images\/menu\/[a-zA-Z0-9._-]+\.webp$/;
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

const requireAuth = createRequireAuth(findPublicUserById);
export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('admin'));

function csvEscape(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Prefix spreadsheet formula triggers to prevent CSV formula injection when opened in Excel/Sheets.
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

adminRouter.get('/reports', (req: AuthenticatedRequest, res) => {
  const requestedDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  const todayRow = db.prepare("SELECT date('now') AS today").get() as { today: string };

  if (requestedDate) {
    if (!VALID_DATE_RE.test(requestedDate) || Number.isNaN(Date.parse(`${requestedDate}T00:00:00Z`))) {
      res.status(400).json({ error: 'invalid_date' });
      return;
    }
  }
  const selectedDate = requestedDate || todayRow.today;

  const summaryRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_orders,
         COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) AS total_revenue
       FROM orders
       WHERE date(created_at) = ?`
    )
    .get(selectedDate) as { total_orders: number; total_revenue: number };

  const statusRows = db
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM orders
       WHERE date(created_at) = ?
       GROUP BY status`
    )
    .all(selectedDate) as Array<{ status: string; count: number }>;

  const statusCounts: Record<string, number> = {
    received: 0,
    preparing: 0,
    ready: 0,
    collected: 0,
    cancelled: 0,
  };
  for (const row of statusRows) {
    statusCounts[row.status] = row.count;
  }

  const topItems = db
    .prepare(
      `SELECT
         mi.id,
         mi.name_en,
         mi.name_hi,
         SUM(oi.quantity) AS total_quantity,
         SUM(oi.quantity * oi.unit_price) AS total_sales
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN menu_items mi ON mi.id = oi.item_id
       WHERE date(o.created_at) = ? AND o.status != 'cancelled'
       GROUP BY mi.id
       ORDER BY total_quantity DESC, mi.id ASC
       LIMIT 5`
    )
    .all(selectedDate) as Array<{
    id: number;
    name_en: string;
    name_hi: string;
    total_quantity: number;
    total_sales: number;
  }>;

  const wasteByReason = db
    .prepare(
      `SELECT reason, SUM(quantity) AS total_quantity, COUNT(*) AS entry_count
       FROM waste_records
       WHERE waste_date = ?
       GROUP BY reason
       ORDER BY total_quantity DESC`
    )
    .all(selectedDate) as Array<{
    reason: string;
    total_quantity: number;
    entry_count: number;
  }>;

  const wasteEntries = db
    .prepare(
      `SELECT
         w.id,
         w.waste_date,
         w.item_id,
         w.quantity,
         w.reason,
         w.created_at,
         mi.name_en,
         mi.name_hi,
         u.name AS logged_by_name
       FROM waste_records w
       JOIN menu_items mi ON mi.id = w.item_id
       LEFT JOIN users u ON u.id = w.logged_by
       WHERE w.waste_date = ?
       ORDER BY w.id DESC`
    )
    .all(selectedDate);

  // Build 7-day daily order counts ending on selectedDate so zero-order days still show on the bar chart.
  const dailyRows = db
    .prepare(
      `SELECT date(created_at) AS day, COUNT(*) AS count
       FROM orders
       WHERE date(created_at) BETWEEN date(?, '-6 days') AND date(?)
       GROUP BY date(created_at)
       ORDER BY day ASC`
    )
    .all(selectedDate, selectedDate) as Array<{ day: string; count: number }>;

  const countsByDay = new Map(dailyRows.map((row) => [row.day, row.count]));
  const ordersPerDay: Array<{ date: string; count: number }> = [];
  const baseDate = new Date(`${selectedDate}T00:00:00Z`);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(baseDate);
    d.setUTCDate(d.getUTCDate() - offset);
    const isoDay = d.toISOString().slice(0, 10);
    ordersPerDay.push({ date: isoDay, count: countsByDay.get(isoDay) ?? 0 });
  }

  res.json({
    selectedDate,
    ordersToday: summaryRow.total_orders,
    revenueToday: summaryRow.total_revenue,
    statusCounts,
    topItems,
    wasteByReason,
    wasteEntries,
    ordersPerDay,
  });
});

adminRouter.get('/menu', (_req: AuthenticatedRequest, res) => {
  const items = db
    .prepare(
      `SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active
       FROM menu_items
       ORDER BY is_active DESC, category_en ASC, id ASC`
    )
    .all() as MenuItemRow[];

  res.json({ items });
});

adminRouter.post(
  '/menu/upload-image',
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
  async (req: AuthenticatedRequest, res: Response) => {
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

adminRouter.post('/menu', (req: AuthenticatedRequest, res) => {
  const nameEn = typeof req.body?.name_en === 'string' ? req.body.name_en.trim() : '';
  const nameHi = typeof req.body?.name_hi === 'string' ? req.body.name_hi.trim() : '';
  const categoryEn = typeof req.body?.category_en === 'string' ? req.body.category_en.trim() : '';
  const categoryHi = typeof req.body?.category_hi === 'string' ? req.body.category_hi.trim() : '';
  const price = Number(req.body?.price);
  const isAvailable = req.body?.is_available === false ? 0 : 1;
  const rawImagePath = typeof req.body?.image_path === 'string' ? req.body.image_path.trim() : null;
  const imagePath = rawImagePath && rawImagePath.length > 0 ? rawImagePath : null;

  if (imagePath && !SAFE_IMAGE_PATH_RE.test(imagePath)) {
    res.status(400).json({ error: 'invalid_image_path' });
    return;
  }

  if (
    !nameEn ||
    !nameHi ||
    !categoryEn ||
    !categoryHi ||
    nameEn.length > 100 ||
    nameHi.length > 100 ||
    categoryEn.length > 60 ||
    categoryHi.length > 60 ||
    !Number.isFinite(price) ||
    price < 0 ||
    price > 10000
  ) {
    res.status(400).json({ error: 'invalid_menu_item' });
    return;
  }

  const result = db
    .prepare(
      `INSERT INTO menu_items (name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(nameEn, nameHi, categoryEn, categoryHi, price, imagePath, isAvailable);

  const created = db
    .prepare(
      'SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active FROM menu_items WHERE id = ?'
    )
    .get(Number(result.lastInsertRowid)) as MenuItemRow;

  res.status(201).json({ item: created });
});

adminRouter.patch('/menu/:id', (req: AuthenticatedRequest, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: 'invalid_item_id' });
    return;
  }

  const existing = db
    .prepare(
      'SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active FROM menu_items WHERE id = ?'
    )
    .get(itemId) as MenuItemRow | undefined;

  if (!existing) {
    res.status(404).json({ error: 'item_not_found' });
    return;
  }

  const nameEn = typeof req.body?.name_en === 'string' ? req.body.name_en.trim() : existing.name_en;
  const nameHi = typeof req.body?.name_hi === 'string' ? req.body.name_hi.trim() : existing.name_hi;
  const categoryEn =
    typeof req.body?.category_en === 'string' ? req.body.category_en.trim() : existing.category_en;
  const categoryHi =
    typeof req.body?.category_hi === 'string' ? req.body.category_hi.trim() : existing.category_hi;
  const price = req.body?.price !== undefined ? Number(req.body.price) : existing.price;
  const isAvailable =
    typeof req.body?.is_available === 'boolean'
      ? req.body.is_available
        ? 1
        : 0
      : existing.is_available;
  const isActive =
    typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : existing.is_active;

  let imagePath = existing.image_path;
  if (req.body?.image_path !== undefined) {
    if (req.body.image_path === null || req.body.image_path === '') {
      imagePath = null;
    } else if (typeof req.body.image_path === 'string' && SAFE_IMAGE_PATH_RE.test(req.body.image_path.trim())) {
      imagePath = req.body.image_path.trim();
    } else {
      res.status(400).json({ error: 'invalid_image_path' });
      return;
    }
  }

  if (
    !nameEn ||
    !nameHi ||
    !categoryEn ||
    !categoryHi ||
    nameEn.length > 100 ||
    nameHi.length > 100 ||
    categoryEn.length > 60 ||
    categoryHi.length > 60 ||
    !Number.isFinite(price) ||
    price < 0 ||
    price > 10000
  ) {
    res.status(400).json({ error: 'invalid_menu_item' });
    return;
  }

  db.prepare(
    `UPDATE menu_items
     SET name_en = ?, name_hi = ?, category_en = ?, category_hi = ?, price = ?, image_path = ?, is_available = ?, is_active = ?
     WHERE id = ?`
  ).run(nameEn, nameHi, categoryEn, categoryHi, price, imagePath, isAvailable, isActive, itemId);

  const updated = db
    .prepare(
      'SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active FROM menu_items WHERE id = ?'
    )
    .get(itemId) as MenuItemRow;

  res.json({ item: updated });
});

adminRouter.get('/users', (_req: AuthenticatedRequest, res) => {
  const users = db
    .prepare('SELECT id, name, email, role, preferred_language FROM users ORDER BY id ASC')
    .all() as PublicUserRow[];

  res.json({ users });
});

adminRouter.patch('/users/:id/role', (req: AuthenticatedRequest, res) => {
  const targetUserId = Number(req.params.id);
  const nextRole = req.body?.role as UserRole;

  if (!Number.isInteger(targetUserId) || targetUserId <= 0 || !VALID_ROLES.includes(nextRole)) {
    res.status(400).json({ error: 'invalid_role_update' });
    return;
  }

  if (targetUserId === req.user!.id) {
    res.status(400).json({ error: 'cannot_change_own_role' });
    return;
  }

  const result = db.prepare('UPDATE users SET role = ? WHERE id = ?').run(nextRole, targetUserId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'user_not_found' });
    return;
  }

  const updated = db
    .prepare('SELECT id, name, email, role, preferred_language FROM users WHERE id = ?')
    .get(targetUserId) as PublicUserRow;

  res.json({ user: updated });
});

adminRouter.get('/export/orders.csv', (_req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT
         o.id AS order_id,
         o.created_at,
         o.order_type,
         o.status,
         o.total_amount,
         u.name AS customer_name,
         u.email AS customer_email,
         GROUP_CONCAT(mi.name_en || ' x' || oi.quantity, '; ') AS items_summary
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN menu_items mi ON mi.id = oi.item_id
       GROUP BY o.id
       ORDER BY o.id DESC`
    )
    .all() as Array<{
    order_id: number;
    created_at: string;
    order_type: string;
    status: string;
    total_amount: number;
    customer_name: string | null;
    customer_email: string | null;
    items_summary: string | null;
  }>;

  const header = ['Order ID', 'Created At', 'Order Type', 'Status', 'Total (INR)', 'Customer Name', 'Customer Email', 'Items'];
  const lines = [header.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.order_id,
        row.created_at,
        row.order_type,
        row.status,
        row.total_amount,
        row.customer_name ?? 'Walk-in',
        row.customer_email ?? '',
        row.items_summary ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mealo-orders.csv"');
  res.send(lines.join('\n'));
});

adminRouter.get('/export/waste.csv', (_req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT
         w.id,
         w.waste_date,
         mi.name_en,
         mi.name_hi,
         w.quantity,
         w.reason,
         u.name AS logged_by_name,
         w.created_at
       FROM waste_records w
       JOIN menu_items mi ON mi.id = w.item_id
       LEFT JOIN users u ON u.id = w.logged_by
       ORDER BY w.id DESC`
    )
    .all() as Array<{
    id: number;
    waste_date: string;
    name_en: string;
    name_hi: string;
    quantity: number;
    reason: string;
    logged_by_name: string | null;
    created_at: string;
  }>;

  const header = ['Waste ID', 'Waste Date', 'Item (EN)', 'Item (HI)', 'Quantity', 'Reason', 'Logged By', 'Logged At'];
  const lines = [header.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.waste_date,
        row.name_en,
        row.name_hi,
        row.quantity,
        row.reason,
        row.logged_by_name ?? '',
        row.created_at,
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mealo-waste-records.csv"');
  res.send(lines.join('\n'));
});
