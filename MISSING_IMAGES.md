# Missing Menu Images

Out of the 14 seeded canteen menu items, 12 dishes have bundled WebP photos in `public/images/menu/`. The remaining 2 seeded items already have their expected `image_path` configured in SQLite, and the `FoodImage` component displays a clean sketch placeholder card until a photo is added at the path below or uploaded via **Admin → Manage Menu**.

| Dish (English / Hindi) | Category | Expected Local Path | Status |
| :--- | :--- | :--- | :--- |
| Veg Sandwich / वेज सैंडविच | Snacks / स्नैक्स | `/images/menu/veg-sandwich.webp` | Placeholder until uploaded |
| Nimbu Pani / नींबू पानी | Drinks / पेय | `/images/menu/nimbu-pani.webp` | Placeholder until uploaded |

## How to add a missing photo

1. Sign in as Admin (`admin@mealo.edu`) and open **Manage Menu**.
2. Click **Edit** next to either item above, upload a JPG, PNG, or WebP photo (max 2 MB), and click **Save changes** — or place an 800×600 WebP file directly at `public/images/menu/<filename>.webp`.
