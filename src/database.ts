import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const databasePath = process.env.DB_PATH || fileURLToPath(new URL('../data/umkm.sqlite', import.meta.url));
mkdirSync(dirname(resolve(databasePath)), { recursive: true });
export const db = new DatabaseSync(databasePath);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')));
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0));
INSERT OR IGNORE INTO products VALUES ('pouch-250','Pouch 250 g',42000),('toples-250','Toples 250 g',42000);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL, product_id TEXT NOT NULL REFERENCES products(id), product_name TEXT NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20), unit_price INTEGER NOT NULL,
 pickup_date TEXT NOT NULL, time TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Disiapkan'
 CHECK(status IN ('Disiapkan','Siap diambil','Selesai')),
 request_key TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(user_id,request_key));
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id);
`);
