# MEALO

Bilingual (English + Hindi) college canteen pre-order and order-tracking web application.

## Folder Structure

- `client/` — React + Tailwind CSS frontend (`client/src/i18n/` contains `en.json` and `hi.json`)
- `server/` — Express auth helpers, password hashing, and role-protected API routes
- `db/` — SQLite schema (`db/schema.sql`), connection helper (`db/database.ts`), and seed script (`db/seed.ts`)
- `public/images/menu/` — Local 800×600 WebP dish photos (`< 100 KB` each, never hotlinked)
- `server.ts` — Main Express + Vite entry point listening on port `3000`

See `FILES.md` for a full file-by-file directory map, `CREDITS.md` and `MISSING_IMAGES.md` for dish photo status, and `TESTING.md` for functional, image, and animation verification checks.

## Prerequisites

- Node.js 20+ (tested on Node 22)
- npm

## Setup & Run Steps

1. Install dependencies:
   ```bash
   npm install
   ```

2. Run in development mode (starts Express API + Vite frontend on port `3000`, creates `db/mealo.db`, applies `db/schema.sql`, and seeds initial data automatically):
   ```bash
   npm run dev
   ```

3. Build and run in production mode:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

4. Open `http://localhost:3000` in your browser.

## Images & Motion Checks

- All menu photos are served locally from `/images/menu/*.webp` (`800×600`, `< 100 KB`), lazy-loaded only when near the viewport (`IntersectionObserver` + `loading="lazy"`), and locked to a 4:3 frame (`FoodImage`) to avoid layout shift.
- Light CSS animations across Student, Staff, and Admin views honour `prefers-reduced-motion: reduce`.
- Run `npm run lint` and `npm run build` plus the verification checks in `TESTING.md` before submitting or presenting the prototype.

## Prototype Demo Accounts

| Role    | Email             | Password     |
| ------- | ----------------- | ------------ |
| Admin   | `admin@mealo.edu` | `admin123`   |
| Staff   | `staff@mealo.edu` | `staff123`   |
| Student | `aarav@mealo.edu` | `student123` |
| Student | `priya@mealo.edu` | `student123` |
| Student | `kabir@mealo.edu` | `student123` |
