// AI-assisted draft - reviewed by team
// Opens a single shared SQLite connection, applies schema.sql, and runs lightweight column migrations.

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), 'db', 'mealo.db');
const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');

export const db = new Database(dbPath);

// WAL mode improves concurrent reads while staff and students interact with the database.
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initializeDatabase(): void {
  const userTableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { name: string } | undefined;

  if (userTableExists) {
    // Migrate pre-existing databases before running schema.sql indexes on new columns.
    const userColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
    if (!userColumns.some((col) => col.name === 'campus_id')) {
      db.exec('ALTER TABLE users ADD COLUMN campus_id TEXT');
    }
    if (!userColumns.some((col) => col.name === 'email_verified')) {
      db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1');
    }
  }

  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schemaSql);

  // Add image_path column on existing databases created before Phase A.
  const menuColumns = db.prepare('PRAGMA table_info(menu_items)').all() as Array<{ name: string }>;
  if (!menuColumns.some((col) => col.name === 'image_path')) {
    db.exec('ALTER TABLE menu_items ADD COLUMN image_path TEXT');
  }
}
