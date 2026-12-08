// Fills the database with a week of sample sales and a few running tables, for demos and training.
// Usage: npm run seed:demo   (refuses to run if real bills already exist, unless --force)
import { openDb } from './db.js';
import { localDate } from './reports.js';
import * as O from './orders.js';
import { nowLocal } from './time.js';

// Shop-local clock as a Date whose getters return shop time (servers may run in UTC).
const shopNow = () => new Date(nowLocal().replace(' ', 'T'));

const db = await openDb();
const force = process.argv.includes('--force');
if ((await db.get(`SELECT COUNT(*) n FROM orders`)).n && !force) {
  console.log('This database already has orders. Not adding demo data (use --force to add anyway).');
  await db.close();
  process.exit(0);
}

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = a => a[Math.floor(rand() * a.length)];

const items = await db.all('SELECT i.id, i.price, c.name cat FROM items i JOIN categories c ON c.id = i.category_id WHERE i.active = 1');
const byCat = c => items.filter(i => i.cat === c);
const weights = [['Chinese', 5], ['Shawarma', 4], ['Mandi', 4], ['Grill & BBQ', 3], ['Tandoori', 2], ['Indian Curries', 2], ['Breads', 3], ['Cool Drinks', 3], ['Desserts', 1]];
const pool = weights.flatMap(([c, w]) => Array(w).fill(c));
const dine = (await db.all(`SELECT t.id FROM tables t JOIN areas a ON a.id = t.area_id WHERE a.kind = 'dine'`)).map(r => r.id);
const parcel = (await db.all(`SELECT t.id FROM tables t JOIN areas a ON a.id = t.area_id WHERE a.kind = 'parcel'`)).map(r => r.id);
const waiters = (await db.all(`SELECT id FROM users WHERE role IN ('waiter','cashier')`)).map(r => r.id);
const cashier = (await db.get(`SELECT id FROM users WHERE role = 'cashier'`))?.id || 1;
// Busy at lunch, very busy at dinner (matches the old system's hourly graph).
const hours = [12, 13, 13, 14, 16, 17, 18, 19, 19, 20, 20, 20, 21, 21, 21, 22];

const ts = (date, h, m) => `${date} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;

async function makeOrder(db, date, h, paid) {
  const isParcel = rand() < 0.3;
  const table = isParcel ? pick(parcel) : pick(dine);
  const o = await O.openOrder(db, { table_id: table, guests: isParcel ? null : 1 + Math.floor(rand() * 5), waiter_id: pick(waiters), created_by: cashier, split: true });
  const n = 1 + Math.floor(rand() * 3);
  const lines = [];
  for (let i = 0; i < n; i++) lines.push({ item_id: pick(byCat(pick(pool))).id, qty: 1 + (rand() < 0.2 ? 1 : 0) });
  await O.addItems(db, o.id, lines);
  const { kot } = await O.sendKot(db, o.id, cashier);
  const m = Math.floor(rand() * 50);
  const start = ts(date, h, m);
  await db.run('UPDATE orders SET created_at = ? WHERE id = ?', [start, o.id]);
  await db.run('UPDATE kots SET created_at = ?, status = ? WHERE id = ?', [start, paid ? 'served' : 'preparing', kot.id]);
  await db.run('UPDATE order_items SET created_at = ? WHERE order_id = ?', [start, o.id]);
  if (!paid) return o;
  if (rand() < 0.08) await O.setDiscount(db, o.id, { type: 'percent', value: 10 });
  const total = (await O.getOrder(db, o.id)).total;
  const mode = rand() < 0.48 ? 'cash' : rand() < 0.82 ? 'upi' : 'card';
  await O.settleOrder(db, o.id, [{ mode, amount: total, tendered: mode === 'cash' ? Math.ceil(total / 100) * 100 : null }], cashier);
  const end = ts(date, Math.min(23, h + (m > 25 ? 1 : 0)), (m + 25) % 60);
  await db.run('UPDATE orders SET billed_at = ?, paid_at = ? WHERE id = ?', [end, end, o.id]);
  await db.run('UPDATE payments SET created_at = ? WHERE order_id = ?', [end, o.id]);
  return o;
}

await db.tx(async db => {
  const now = shopNow();
  for (let d = 7; d >= 0; d--) {
    const day = new Date(now); day.setDate(day.getDate() - d);
    const date = localDate(day);
    const weekend = [0, 5, 6].includes(day.getDay());
    const count = d === 0 ? 30 : (weekend ? 62 : 48) + Math.floor(rand() * 12);
    for (let i = 0; i < count; i++) {
      const h = pick(hours);
      if (d === 0 && h >= now.getHours()) continue;
      await makeOrder(db, date, h, true);
    }
    const exp = [['Vegetables', 1200], ['Gas', 950], ['Staff food & tea', 300], ['Meat & chicken', 6800]];
    for (const [c, a] of exp) if (rand() < 0.7) await db.run('INSERT INTO expenses (date, category, amount, note, user_id) VALUES (?, ?, ?, ?, ?)', [date, c, a + Math.floor(rand() * 400), 'Sample', 1]);
  }
  // Leave a few tables running right now.
  const today = localDate(now);
  for (let i = 0; i < 6; i++) await makeOrder(db, today, Math.max(0, now.getHours() - (i % 2)), false);
});
await db.close();
console.log('Demo data added: about a week of bills, expenses and a few running tables.');
