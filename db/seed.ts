// AI-assisted draft - reviewed by team
// Seeds initial prototype accounts and 14 bilingual Indian canteen items only when tables are empty.

import { db } from './database.ts';
import { hashPassword } from '../server/password.ts';

interface SeedUser {
  name: string;
  campus_id: string;
  email: string;
  password: string;
  role: 'admin' | 'staff' | 'student';
  preferred_language: 'en' | 'hi';
}

interface SeedMenuItem {
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path: string;
  is_available: number;
  is_active: number;
}

const INITIAL_USERS: SeedUser[] = [
  {
    name: 'Meera Deshmukh',
    campus_id: 'ADM-001',
    email: 'admin@mealo.edu',
    password: 'admin123',
    role: 'admin',
    preferred_language: 'en',
  },
  {
    name: 'Ramesh Kumar',
    campus_id: 'STF-001',
    email: 'staff@mealo.edu',
    password: 'staff123',
    role: 'staff',
    preferred_language: 'hi',
  },
  {
    name: 'Aarav Sharma',
    campus_id: '2024CS101',
    email: 'aarav@mealo.edu',
    password: 'student123',
    role: 'student',
    preferred_language: 'en',
  },
  {
    name: 'Priya Verma',
    campus_id: '2024EC102',
    email: 'priya@mealo.edu',
    password: 'student123',
    role: 'student',
    preferred_language: 'hi',
  },
  {
    name: 'Kabir Patel',
    campus_id: '2024ME103',
    email: 'kabir@mealo.edu',
    password: 'student123',
    role: 'student',
    preferred_language: 'en',
  },
];

const INITIAL_MENU_ITEMS: SeedMenuItem[] = [
  {
    name_en: 'Masala Dosa',
    name_hi: 'मसाला डोसा',
    category_en: 'Meals',
    category_hi: 'खाना',
    price: 60,
    image_path: '/images/menu/masala-dosa.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Veg Thali',
    name_hi: 'वेज थाली',
    category_en: 'Meals',
    category_hi: 'खाना',
    price: 95,
    image_path: '/images/menu/veg-thali.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Samosa',
    name_hi: 'समोसा',
    category_en: 'Snacks',
    category_hi: 'स्नैक्स',
    price: 15,
    image_path: '/images/menu/samosa.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Chai',
    name_hi: 'चाय',
    category_en: 'Drinks',
    category_hi: 'पेय',
    price: 12,
    image_path: '/images/menu/chai.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Poha',
    name_hi: 'पोहा',
    category_en: 'Breakfast',
    category_hi: 'नाश्ता',
    price: 30,
    image_path: '/images/menu/poha.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Chole Bhature',
    name_hi: 'छोले भटूरे',
    category_en: 'Meals',
    category_hi: 'खाना',
    price: 70,
    image_path: '/images/menu/chole-bhature.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Aloo Paratha',
    name_hi: 'आलू पराठा',
    category_en: 'Breakfast',
    category_hi: 'नाश्ता',
    price: 40,
    image_path: '/images/menu/aloo-paratha.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Idli Sambar',
    name_hi: 'इडली सांभर',
    category_en: 'Breakfast',
    category_hi: 'नाश्ता',
    price: 45,
    image_path: '/images/menu/idli-sambar.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Vada Pav',
    name_hi: 'वड़ा पाव',
    category_en: 'Snacks',
    category_hi: 'स्नैक्स',
    price: 20,
    image_path: '/images/menu/vada-pav.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Veg Sandwich',
    name_hi: 'वेज सैंडविच',
    category_en: 'Snacks',
    category_hi: 'स्नैक्स',
    price: 35,
    image_path: '/images/menu/veg-sandwich.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Paneer Roll',
    name_hi: 'पनीर रोल',
    category_en: 'Snacks',
    category_hi: 'स्नैक्स',
    price: 65,
    image_path: '/images/menu/paneer-roll.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Rajma Chawal',
    name_hi: 'राजमा चावल',
    category_en: 'Meals',
    category_hi: 'खाना',
    price: 75,
    image_path: '/images/menu/rajma-chawal.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Cold Coffee',
    name_hi: 'कोल्ड कॉफी',
    category_en: 'Drinks',
    category_hi: 'पेय',
    price: 45,
    image_path: '/images/menu/cold-coffee.webp',
    is_available: 1,
    is_active: 1,
  },
  {
    name_en: 'Nimbu Pani',
    name_hi: 'नींबू पानी',
    category_en: 'Drinks',
    category_hi: 'पेय',
    price: 20,
    image_path: '/images/menu/nimbu-pani.webp',
    is_available: 1,
    is_active: 1,
  },
];

export function seedDatabase(): void {
  const userCountRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  if (userCountRow.count === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (name, campus_id, email, password_hash, role, preferred_language, email_verified) VALUES (?, ?, ?, ?, ?, ?, 1)'
    );
    const seedUsersTx = db.transaction((users: SeedUser[]) => {
      for (const user of users) {
        insertUser.run(
          user.name,
          user.campus_id,
          user.email,
          hashPassword(user.password),
          user.role,
          user.preferred_language
        );
      }
    });
    seedUsersTx(INITIAL_USERS);
  } else {
    const backfillCampusId = db.prepare(
      'UPDATE users SET campus_id = ?, email_verified = 1 WHERE LOWER(email) = ? AND campus_id IS NULL'
    );
    const backfillUsersTx = db.transaction((users: SeedUser[]) => {
      for (const user of users) {
        backfillCampusId.run(user.campus_id, user.email.toLowerCase());
      }
    });
    backfillUsersTx(INITIAL_USERS);
  }

  const menuCountRow = db.prepare('SELECT COUNT(*) AS count FROM menu_items').get() as { count: number };
  if (menuCountRow.count === 0) {
    const insertItem = db.prepare(
      'INSERT INTO menu_items (name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const seedMenuTx = db.transaction((items: SeedMenuItem[]) => {
      for (const item of items) {
        insertItem.run(
          item.name_en,
          item.name_hi,
          item.category_en,
          item.category_hi,
          item.price,
          item.image_path,
          item.is_available,
          item.is_active
        );
      }
    });
    seedMenuTx(INITIAL_MENU_ITEMS);
  } else {
    // Backfill image_path on existing seeded items created prior to Phase A.
    const backfillImagePath = db.prepare(
      'UPDATE menu_items SET image_path = ? WHERE name_en = ? AND image_path IS NULL'
    );
    const backfillTx = db.transaction((items: SeedMenuItem[]) => {
      for (const item of items) {
        backfillImagePath.run(item.image_path, item.name_en);
      }
    });
    backfillTx(INITIAL_MENU_ITEMS);
  }
}
