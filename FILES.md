# MEALO Project Files

Complete guide to the folders and source files in the MEALO prototype.

## Root & Documentation

- `server.ts` — Main Express server (port `3000`), serving `/images/menu/*` static WebP files, `/api/*` routes, and Vite/dist SPA fallback.
- `package.json` — Scripts (`dev`, `build`, `start`, `lint`) and runtime/dev dependencies.
- `vite.config.ts` — Vite + React + Tailwind configuration.
- `index.html` — HTML entry loading Caveat, Plus Jakarta Sans, and Noto Sans Devanagari fonts.
- `README.md` — Setup, run steps, and prototype demo credentials.
- `FILES.md` — This file directory map.
- `TESTING.md` — End-to-end QA checklist covering roles, images, slow network behavior, and animations.
- `CREDITS.md` — Asset table for bundled 800×600 WebP dish photos under `public/images/menu/`.
- `MISSING_IMAGES.md` — List of seeded menu items showing placeholders until photos are uploaded.

## Database (`db/`)

- `db/schema.sql` — SQLite schema (`users`, `menu_items`, `orders`, `order_items`, `waste_records`).
- `db/database.ts` — SQLite connection (`better-sqlite3`), schema bootstrap, and `image_path` column migration.
- `db/seed.ts` — Seeds 5 demo users, 14 bilingual menu items with `image_path`, and backfills missing `image_path` values.
- `db/mealo.db` — Persistent SQLite database created at runtime.

## Backend (`server/`)

- `server/auth.ts` — Signed Bearer token verification and role authorization middleware (`student`, `staff`, `admin`).
- `server/password.ts` — Password hashing and verification using Node `scrypt`.
- `server/routes/authRoutes.ts` — Login, current user, and language preference routes.
- `server/routes/studentRoutes.ts` — Student menu, pre-order placement (server availability re-check + `image_path` on items), order list, and `received`-only cancel.
- `server/routes/staffRoutes.ts` — Staff live order queue (with item `image_path`), forward-only status advance, cancel, sold-out toggle, walk-in orders, and daily waste log.
- `server/routes/adminRoutes.ts` — Date-filtered reports, 7-day order counts, menu CRUD, JPG/PNG/WebP upload (`multer` + `sharp` -> 800×600 WebP `< 100 KB`), user role management, and CSV exports.

## Frontend (`client/src/`)

- `client/src/main.tsx` — React application mount point.
- `client/src/App.tsx` — Role-protected routing shell (`LoginPage`, `StudentHome`, `StaffHome`, `AdminHome`, `ForbiddenView`).
- `client/src/index.css` — Palette tokens, typography defaults, light UI keyframes, and `prefers-reduced-motion: reduce` overrides.
- `client/src/lib/api.ts` — Typed fetch wrapper with Bearer token auth and error code handling.
- `client/src/lib/types.ts` — Shared TypeScript interfaces (`MenuItem`, `OrderRecord`, `WasteRecord`, `AdminReportData`).
- `client/src/context/AuthContext.tsx` — In-memory auth session state.
- `client/src/context/LanguageContext.tsx` — Bilingual `en` / `hi` switcher backed by `localStorage` and server preference sync.
- `client/src/i18n/index.ts` — Lightweight translation lookup helper.
- `client/src/i18n/en.json` — All English UI copy.
- `client/src/i18n/hi.json` — All everyday Hindi UI copy.

### Pages (`client/src/pages/`)

- `client/src/pages/LoginPage.tsx` — Login screen with language switch and demo account quick-fill.
- `client/src/pages/StudentHome.tsx` — Student tab coordinator, cart state, cart count bump tick, 200 ms tab fade, and 10 s order polling.
- `client/src/pages/StaffHome.tsx` — Staff tab coordinator, 10 s polling, and 3 s new-order pulse tracking.
- `client/src/pages/AdminHome.tsx` — Admin tab coordinator, report date filter, image upload handler, and CSV export handler.
- `client/src/pages/ForbiddenView.tsx` — Bilingual access-restricted screen.

### Components (`client/src/components/`)

- `client/src/components/AppShell.tsx` — Shared top header, desktop sidebar/nav, mobile floating tap bar, and cart bump badge container.
- `client/src/components/CafeDoodles.tsx` — Hand-drawn cobalt line-art SVG illustrations for the login poster and missing-photo dish placeholders.
- `client/src/components/LanguageSwitch.tsx` — `English | हिन्दी` switcher rendered on every screen.
- `client/src/components/FoodImage.tsx` — Reusable 4:3 dish photo component (`width=800`, `height=600`, `IntersectionObserver` viewport-near lazy loading, warm cream skeleton, dimmed sold-out overlay, and missing-photo fallback).
- `client/src/components/OrderProgressBar.tsx` — 4-step progress bar with 300 ms fill animation and active gold glow.
- `client/src/components/StudentMenuTab.tsx` — Student menu 2-column mobile grid, category filter bar, search, staggered first-8 card entrance, and 150 ms Add button press.
- `client/src/components/StudentCartTab.tsx` — Cart with thumbnails, live total, quantity cross-fade, Pay at pickup summary, and self-drawing SVG checkmark on confirmation.
- `client/src/components/StudentOrdersTab.tsx` — Active & past orders with item thumbnails, 4-step progress bar, and cancel confirmation.
- `client/src/components/StaffOrdersTab.tsx` — Live kitchen queue with 48 px item thumbnails, 200 ms new-order slide-in, 3 s pulsing New badge, and instant-feedback status buttons.
- `client/src/components/StaffSoldOutTab.tsx` — Sold-out list with 150 ms smooth toggle switches.
- `client/src/components/StaffWalkInTab.tsx` — Walk-in counter order builder.
- `client/src/components/StaffWasteTab.tsx` — Daily waste entry form and today's log.
- `client/src/components/AdminDashboardTab.tsx` — Date-filtered reports, top 5 items, waste reasons, CSV export, and 400 ms animated 7-day bar chart.
- `client/src/components/AdminMenuTab.tsx` — Menu add/edit form with photo upload + preview before saving, and 40 px thumbnail menu table.
- `client/src/components/AdminUsersTab.tsx` — User list and role selector.

## Public Assets (`public/images/menu/`)

- `aloo-paratha.webp`, `chai.webp`, `chole-bhature.webp`, `cold-coffee.webp`, `idli-sambar.webp`, `masala-dosa.webp`, `paneer-roll.webp`, `poha.webp`, `rajma-chawal.webp`, `samosa.webp`, `vada-pav.webp`, `veg-thali.webp`.
