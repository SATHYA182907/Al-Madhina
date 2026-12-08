import crypto from 'node:crypto';
import { hashPin } from './auth.js';
import { openConnection } from './pg.js';
import { NOW_SQL } from './time.js';

/**
 * Opens the database, creates the tables if needed and adds the starter data on a brand-new database.
 * Options: { url } a Postgres URL (default DATABASE_URL), { dir } a folder for the embedded database, or ':memory:'.
 */
export async function openDb(opts = {}) {
  const db = await openConnection(opts);
  await db.tx(async t => {
    // Several serverless copies may start at once: only one creates the tables and starter data.
    await t.get('SELECT pg_advisory_xact_lock(4210731)');
    await t.exec(SCHEMA);
    // Supabase publishes tables through its own web API to anyone holding the public "anon" key, which the screens
    // need for live updates. Row Level Security with no policies closes that API completely; the POS server
    // connects as the database owner and is not affected.
    await t.exec(TABLES.map(x => `ALTER TABLE ${x} ENABLE ROW LEVEL SECURITY;`).join('\n'));
    await seed(t);
  });
  return db;
}

/** Same as openDb, but returns at once; every query waits until the database is ready (used by serverless functions). */
export function lazyDb(opts) {
  let p = null;
  const ready = () => (p ||= openDb(opts).catch(e => { p = null; throw e; }));
  const call = name => async (...a) => (await ready())[name](...a);
  return { kind: 'lazy', inTx: false, all: call('all'), get: call('get'), run: call('run'), exec: call('exec'), tx: call('tx'), close: call('close'), ready };
}

const TS = `TEXT NOT NULL DEFAULT (${NOW_SQL})`;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier','waiter','kitchen')),
  pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at ${TS});
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at ${TS});
CREATE TABLE IF NOT EXISTS login_failures (user_id INTEGER PRIMARY KEY REFERENCES users(id), count INTEGER NOT NULL, at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS areas (id SERIAL PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'dine' CHECK (kind IN ('dine','parcel')), sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS tables (id SERIAL PRIMARY KEY, area_id INTEGER NOT NULL REFERENCES areas(id), name TEXT NOT NULL, capacity INTEGER NOT NULL DEFAULT 4, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS categories (id SERIAL PRIMARY KEY, name TEXT NOT NULL, station TEXT NOT NULL DEFAULT 'kitchen', sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL, code TEXT, price DOUBLE PRECISION NOT NULL,
  is_veg INTEGER NOT NULL DEFAULT 0, description TEXT, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, available INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY, table_id INTEGER REFERENCES tables(id), sub_label TEXT NOT NULL DEFAULT 'A',
  type TEXT NOT NULL DEFAULT 'dine' CHECK (type IN ('dine','parcel')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','billed','paid','cancelled')),
  bill_no INTEGER UNIQUE, guests INTEGER, waiter_id INTEGER REFERENCES users(id), customer_name TEXT, customer_phone TEXT, note TEXT,
  discount_type TEXT CHECK (discount_type IN ('flat','percent')), discount_value DOUBLE PRECISION NOT NULL DEFAULT 0,
  subtotal DOUBLE PRECISION NOT NULL DEFAULT 0, discount DOUBLE PRECISION NOT NULL DEFAULT 0, tax DOUBLE PRECISION NOT NULL DEFAULT 0,
  round_off DOUBLE PRECISION NOT NULL DEFAULT 0, total DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id), cancel_reason TEXT,
  created_at ${TS}, billed_at TEXT, paid_at TEXT);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_paid_at ON orders(paid_at);
CREATE INDEX IF NOT EXISTS orders_table ON orders(table_id);
CREATE TABLE IF NOT EXISTS kots (
  id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), kot_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','ready','served')), note TEXT,
  created_by INTEGER REFERENCES users(id), created_at ${TS}, ready_at TEXT);
CREATE INDEX IF NOT EXISTS kots_status ON kots(status);
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), kot_id INTEGER REFERENCES kots(id),
  item_id INTEGER REFERENCES items(id), name TEXT NOT NULL, category_id INTEGER, station TEXT, price DOUBLE PRECISION NOT NULL, qty INTEGER NOT NULL,
  note TEXT, is_parcel INTEGER NOT NULL DEFAULT 0, void INTEGER NOT NULL DEFAULT 0, void_reason TEXT,
  created_at ${TS});
CREATE INDEX IF NOT EXISTS oi_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS oi_kot ON order_items(kot_id);
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), mode TEXT NOT NULL CHECK (mode IN ('cash','upi','card')),
  amount DOUBLE PRECISION NOT NULL, tendered DOUBLE PRECISION, change_due DOUBLE PRECISION NOT NULL DEFAULT 0, user_id INTEGER REFERENCES users(id),
  created_at ${TS});
CREATE INDEX IF NOT EXISTS payments_order ON payments(order_id);
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, amount DOUBLE PRECISION NOT NULL, note TEXT,
  user_id INTEGER REFERENCES users(id), created_at ${TS});
`;

/** Tables in the order they must be restored (parents first). */
export const TABLES = ['settings', 'meta', 'users', 'sessions', 'login_failures', 'areas', 'tables', 'categories', 'items', 'counters', 'orders', 'kots', 'order_items', 'payments', 'expenses'];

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

async function seed(db) {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', [k, v]);
  // Secret name of the live-updates channel; only logged-in staff are told it.
  await db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', ['realtime_topic', 'pos-' + crypto.randomBytes(16).toString('hex')]);
  if ((await db.get('SELECT COUNT(*) n FROM users')).n > 0) return;

  const u = (name, role, pin) => db.run('INSERT INTO users (name, role, pin_hash) VALUES (?, ?, ?)', [name, role, hashPin(pin)]);
  await u('Owner', 'admin', '1234');
  await u('Cashier', 'cashier', '1111');
  await u('Waiter 1', 'waiter', '2222');
  await u('Kitchen', 'kitchen', '3333');

  const area = async (name, kind, sort) => (await db.get('INSERT INTO areas (name, kind, sort) VALUES (?, ?, ?) RETURNING id', [name, kind, sort])).id;
  const table = (a, name, cap, sort) => db.run('INSERT INTO tables (area_id, name, capacity, sort) VALUES (?, ?, ?, ?)', [a, name, cap, sort]);
  const hall = await area('Main Hall', 'dine', 1);
  for (let i = 1; i <= 10; i++) await table(hall, `T${i}`, i === 3 || i === 10 ? 2 : 4, i);
  const fam = await area('Family Cabins', 'dine', 2);
  for (let i = 1; i <= 5; i++) await table(fam, `F${i}`, 6, i);
  const par = await area('Parcel', 'parcel', 3);
  for (let i = 1; i <= 10; i++) await table(par, `P${i}`, 1, i);

  // Starter menu. Prices are placeholders; the restaurant edits them in Menu.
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
  for (const [ci, [name, station, list]] of menu.entries()) {
    const cid = (await db.get('INSERT INTO categories (name, station, sort) VALUES (?, ?, ?) RETURNING id', [name, station, ci + 1])).id;
    for (const [i, x] of list.entries())
      await db.run('INSERT INTO items (category_id, name, code, price, is_veg, description, sort) VALUES (?, ?, ?, ?, ?, ?, ?)', [cid, x[0], x[1], x[2], x[3], x[4] || null, i + 1]);
  }
}

/** Next value of a named counter (bill numbers, KOT numbers). Safe when several people bill at once. */
export async function nextCounter(db, name) {
  return (await db.get('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET value = counters.value + 1 RETURNING value', [name])).value;
}

export async function getSettings(db) {
  const s = Object.fromEntries((await db.all('SELECT key, value FROM settings')).map(r => [r.key, r.value]));
  return { ...DEFAULT_SETTINGS, ...s };
}

export async function realtimeTopic(db) {
  return (await db.get(`SELECT value FROM meta WHERE key = 'realtime_topic'`))?.value || null;
}
