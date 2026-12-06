# Missing Menu Images

Out of the 14 seeded canteen menu items, 6 signature dishes currently have bundled WebP photos in `public/images/menu/`. The remaining 8 seeded items already have their expected `image_path` configured in SQLite, and the `FoodImage` component displays a clean placeholder card until a photo is added at the path below or uploaded via **Admin → Manage Menu**.

| Dish (English / Hindi) | Category | Expected Local Path | Status |
| :--- | :--- | :--- | :--- |
| Aloo Paratha / आलू पराठा | Breakfast / नाश्ता | `/images/menu/aloo-paratha.webp` | Placeholder until uploaded |
| Idli Sambar / इडली सांभर | Breakfast / नाश्ता | `/images/menu/idli-sambar.webp` | Placeholder until uploaded |
| Vada Pav / वड़ा पाव | Snacks / स्नैक्स | `/images/menu/vada-pav.webp` | Placeholder until uploaded |
| Veg Sandwich / वेज सैंडविच | Snacks / स्नैक्स | `/images/menu/veg-sandwich.webp` | Placeholder until uploaded |
| Paneer Roll / पनीर रोल | Snacks / स्नैक्स | `/images/menu/paneer-roll.webp` | Placeholder until uploaded |
| Rajma Chawal / राजमा चावल | Meals / खाना | `/images/menu/rajma-chawal.webp` | Placeholder until uploaded |
| Cold Coffee / कोल्ड कॉफी | Drinks / पेय | `/images/menu/cold-coffee.webp` | Placeholder until uploaded |
| Nimbu Pani / नींबू पानी | Drinks / पेय | `/images/menu/nimbu-pani.webp` | Placeholder until uploaded |

## How to add a missing photo

1. Sign in as Admin (`admin@mealo.edu`) and open **Manage Menu**.
2. Click **Edit** next to any item above, upload a JPG, PNG, or WebP photo (max 2 MB), and click **Save changes** — or place an 800×600 WebP file directly at `public/images/menu/<filename>.webp`.
