import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { hashPin } from './auth.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');

export function openDb(file = process.env.DB_FILE || path.join(DATA_DIR, 'almadina.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  seed(db);
  return db;
}

function migrate(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier','waiter','kitchen')),
    pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS areas (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'dine' CHECK (kind IN ('dine','parcel')), sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS tables (id INTEGER PRIMARY KEY, area_id INTEGER NOT NULL REFERENCES areas(id), name TEXT NOT NULL, capacity INTEGER NOT NULL DEFAULT 4, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, station TEXT NOT NULL DEFAULT 'kitchen', sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL, code TEXT, price REAL NOT NULL,
    is_veg INTEGER NOT NULL DEFAULT 0, description TEXT, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, available INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, table_id INTEGER REFERENCES tables(id), sub_label TEXT NOT NULL DEFAULT 'A',
    type TEXT NOT NULL DEFAULT 'dine' CHECK (type IN ('dine','parcel')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','billed','paid','cancelled')),
    bill_no INTEGER UNIQUE, guests INTEGER, waiter_id INTEGER REFERENCES users(id), customer_name TEXT, customer_phone TEXT, note TEXT,
    discount_type TEXT CHECK (discount_type IN ('flat','percent')), discount_value REAL NOT NULL DEFAULT 0,
    subtotal REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, round_off REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id), cancel_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), billed_at TEXT, paid_at TEXT);
  CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS orders_paid_at ON orders(paid_at);
  CREATE TABLE IF NOT EXISTS kots (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), kot_no INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','ready','served')), note TEXT,
    created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), ready_at TEXT);
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), kot_id INTEGER REFERENCES kots(id),
    item_id INTEGER REFERENCES items(id), name TEXT NOT NULL, category_id INTEGER, station TEXT, price REAL NOT NULL, qty INTEGER NOT NULL,
    note TEXT, is_parcel INTEGER NOT NULL DEFAULT 0, void INTEGER NOT NULL DEFAULT 0, void_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE INDEX IF NOT EXISTS oi_order ON order_items(order_id);
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), mode TEXT NOT NULL CHECK (mode IN ('cash','upi','card')),
    amount REAL NOT NULL, tendered REAL, change_due REAL NOT NULL DEFAULT 0, user_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, amount REAL NOT NULL, note TEXT,
    user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  `);
}

export const DEFAULT_SETTINGS = {
  restaurant_name: 'Al Madina',
  tagline: 'Mandi & Grill Expert',
  address: '',
  phone: '',
  gstin: '',
  gst_rate: '5',
  gst_inclusive: '0',
  bill_footer: 'Thank you! Visit again',
  print_width: '80'
};

function seed(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return;

  const tx = db.transaction(() => {
    const u = db.prepare('INSERT INTO users (name, role, pin_hash) VALUES (?, ?, ?)');
    u.run('Owner', 'admin', hashPin('1234'));
    u.run('Cashier', 'cashier', hashPin('1111'));
    u.run('Waiter 1', 'waiter', hashPin('2222'));
    u.run('Kitchen', 'kitchen', hashPin('3333'));

    const a = db.prepare('INSERT INTO areas (name, kind, sort) VALUES (?, ?, ?)');
    const t = db.prepare('INSERT INTO tables (area_id, name, capacity, sort) VALUES (?, ?, ?, ?)');
    const hall = a.run('Main Hall', 'dine', 1).lastInsertRowid;
    for (let i = 1; i <= 10; i++) t.run(hall, `T${i}`, i === 3 || i === 10 ? 2 : 4, i);
    const fam = a.run('Family Cabins', 'dine', 2).lastInsertRowid;
    for (let i = 1; i <= 5; i++) t.run(fam, `F${i}`, 6, i);
    const par = a.run('Parcel', 'parcel', 3).lastInsertRowid;
    for (let i = 1; i <= 10; i++) t.run(par, `P${i}`, 1, i);

    // Starter menu. Prices are placeholders; the restaurant edits them in Menu.
    const c = db.prepare('INSERT INTO categories (name, station, sort) VALUES (?, ?, ?)');
    const it = db.prepare('INSERT INTO items (category_id, name, code, price, is_veg, description, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const menu = [
      ['Mandi', 'mandi', [
        ['Chicken Mandi Quarter', 'CMQ', 220, 0, 'Smoked rice, roast chicken'], ['Chicken Mandi Half', 'CMH', 420, 0, 'Serves 2'], ['Chicken Mandi Full', 'CMF', 780, 0, 'Serves 4'],
        ['Alfaham Mandi Quarter', 'AMQ', 240, 0, 'Charcoal grilled chicken'], ['Alfaham Mandi Half', 'AMH', 460, 0, 'Serves 2'], ['Alfaham Mandi Full', 'AMF', 860, 0, 'Serves 4'],
        ['Mutton Mandi Single', 'MMS', 380, 0, 'Slow-cooked lamb'], ['Mutton Mandi Full', 'MMF', 1450, 0, 'Serves 4'], ['Fish Mandi', 'FM', 320, 0, ''],
        ['Mandi Rice Plain', 'MR', 120, 1, 'With salad & sauce']]],
      ['Grill & BBQ', 'grill', [
        ['Alfaham Chicken Quarter', 'AQ', 170, 0, ''], ['Alfaham Chicken Half', 'AH', 320, 0, ''], ['Alfaham Chicken Full', 'AF', 600, 0, ''],
        ['Peri Peri Grill Half', 'PPH', 340, 0, ''], ['BBQ Chicken Full', 'BBQ', 580, 0, ''], ['Grill Chicken Full', 'GCF', 560, 0, '']]],
      ['Tandoori', 'grill', [
        ['Tandoori Chicken Half', 'TCH', 280, 0, ''], ['Tandoori Chicken Full', 'TCF', 520, 0, ''], ['Chicken Tikka', 'CT', 240, 0, '6 pcs'],
        ['Chicken Seekh Kebab', 'SK', 240, 0, '4 pcs'], ['Paneer Tikka', 'PT', 220, 1, '']]],
      ['Shawarma', 'shawarma', [
        ['Normal Shawarma', 'NS', 100, 0, ''], ['Special Shawarma', 'SS', 130, 0, ''], ['Shawarma Plate', 'SP', 180, 0, ''], ['Mexican Shawarma', 'MS', 140, 0, '']]],
      ['Chinese', 'chinese', [
        ['Chicken Fried Rice', 'CFR', 130, 0, ''], ['Veg Fried Rice', 'VFR', 110, 1, ''], ['Egg Fried Rice', 'EFR', 120, 0, ''], ['Chicken Noodles', 'CN', 130, 0, ''],
        ['Veg Noodles', 'VN', 110, 1, ''], ['Chilli Chicken', 'CC', 140, 0, ''], ['Chicken 65', 'C65', 150, 0, ''], ['Gobi Manchurian', 'GM', 120, 1, '']]],
      ['Indian Curries', 'indian', [
        ['Butter Chicken', 'BC', 220, 0, ''], ['Chicken Chettinad', 'CCH', 200, 0, ''], ['Mutton Curry', 'MC', 260, 0, ''], ['Paneer Butter Masala', 'PBM', 190, 1, ''], ['Dal Fry', 'DF', 120, 1, '']]],
      ['Breads', 'grill', [
        ['Parotta', 'PR', 20, 1, ''], ['Butter Naan', 'BN', 45, 1, ''], ['Kuboos (2 pcs)', 'KB', 30, 1, 'Arabic bread'], ['Tandoori Roti', 'TR', 25, 1, '']]],
      ['Cool Drinks', 'bar', [
        ['Fresh Lime Soda', 'FLS', 50, 1, ''], ['Fresh Lime Mint', 'FLM', 60, 1, ''], ['Pepsi 750ml', 'P75', 45, 1, ''], ['Water Bottle', 'WB', 20, 1, '']]],
      ['Desserts', 'bar', [['Kunafa', 'KN', 180, 1, ''], ['Ice Cream', 'IC', 60, 1, '']]]
    ];
    menu.forEach(([name, station, list], ci) => {
      const cid = c.run(name, station, ci + 1).lastInsertRowid;
      list.forEach((x, i) => it.run(cid, x[0], x[1], x[2], x[3], x[4] || null, i + 1));
    });
  });
  tx();
}

/** Next value of a named counter (bill numbers, KOT numbers). Must run inside a transaction. */
export function nextCounter(db, name) {
  db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(name);
  return db.prepare('SELECT value FROM counters WHERE name = ?').get(name).value;
}

export function getSettings(db) {
  const s = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));
  return { ...DEFAULT_SETTINGS, ...s };
}
