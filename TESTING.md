# MEALO Testing & Quality Checklist

## 1. Automated Build, Type & Asset Checks

1. **TypeScript & production bundle**:
   ```bash
   npm run lint
   npm run build
   ```
2. **Image format, dimensions & 100 KB budget**:
   - Confirm every file in `public/images/menu/` is valid WebP, `800×600` (4:3), and `< 100 KB`.
   - Confirm zero external image URLs (`http://` / `https://`) exist in `client/src/`, `server/`, or `db/` (no hotlinking).
   - Confirm `CREDITS.md` lists every bundled asset and `MISSING_IMAGES.md` lists seeded dishes using fallback placeholders.
3. **Bilingual alt text**:
   - Switch between **English** and **हिन्दी** and inspect rendered `<img>` `alt` attributes across Student Menu, Cart, My Orders, Staff Live Orders, and Admin Menu Management to confirm each uses the dish's localized `name_en` or `name_hi`.

## 2. Layout Shift (CLS) & Slow Network Throttling

1. Open Chrome DevTools → **Network** → choose **Slow 3G** (or throttle `/images/menu/*`) and reload as a Student (`aarav@mealo.edu` / `student123`).
2. Confirm:
   - Dish cards immediately display fixed 4:3 cream skeletons (`#EFE8DA`) with `width="800"` and `height="600"` (`aspect-[4/3]`) before images finish downloading, producing **zero layout shift** when photos pop in.
   - Dish names, prices, category filters, search, and **Add** buttons remain immediately interactive even while photos are still loading.
   - Off-screen dish photos below the fold do not fetch until scrolled within `200px` of the viewport (`IntersectionObserver` + `loading="lazy"`).
   - Missing image paths (`/images/menu/aloo-paratha.webp`, etc.) return `404` and render the `FoodImage` sketch fallback card without broken-image icons.

## 3. Role-Based Visual & Animation Checks

- **Student**:
  - 2-column card grid on mobile (`>= 360px`), 1-column on very narrow screens (`< 360px`), category filter bar above menu, sold-out items dimmed with **Sold out / ख़त्म**.
  - First 8 menu cards fade and rise `8px` staggered by `40ms` on initial load; Add button shows `150ms` scale press; Cart icon/count bumps once; Cart quantities cross-fade; tab transitions fade over `200ms`.
  - Order confirmation draws a green SVG checkmark once (`< 600ms`); active order progress bar fills over `300ms` with a gentle gold glow.
- **Staff (`staff@mealo.edu`)**:
  - Live queue shows `48px` item thumbnails; newly arrived orders slide in once (`200ms`) with a gold **New / नया** badge that pulses for `3s` then stops; status buttons react immediately on tap (`transition-none`); Sold-out toggles animate smoothly over `150ms`.
- **Admin (`admin@mealo.edu`)**:
  - Upload a JPG/PNG/WebP photo (`<= 2 MB`), verify preview renders before saving, confirm server saves `< 100 KB` WebP under `public/images/menu/`, and verify `40px` thumbnails in the menu table and `400ms` bar chart growth on Overview load.

## 4. `prefers-reduced-motion` Verification

1. Enable **Emulate CSS media feature `prefers-reduced-motion: reduce`** in DevTools Rendering panel (or OS Accessibility → Reduce motion).
2. Reload Student, Staff, and Admin views and confirm all animations (`mealo-card-enter`, `mealo-cart-bump`, `mealo-qty-fade`, `mealo-page-fade`, `mealo-check-circle`, `mealo-check-mark`, `mealo-step-fill-enter`, `mealo-gold-glow`, `mealo-bar-grow`, `mealo-order-slide`, `mealo-new-pulse`, and `animate-pulse`) and transitions are disabled while final visual states remain fully visible.
