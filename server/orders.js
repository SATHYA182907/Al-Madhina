import { nextCounter, getSettings } from './db.js';
import { NOW_SQL } from './time.js';

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

/** Pure bill maths so it can be tested on its own. */
export function computeTotals(lines, { discountType, discountValue = 0, gstRate = 0, gstInclusive = false }) {
  const subtotal = r2(lines.filter(l => !l.void).reduce((s, l) => s + l.price * l.qty, 0));
  let discount = 0;
  if (discountType === 'percent') discount = r2(subtotal * Math.min(Math.max(discountValue, 0), 100) / 100);
  else if (discountType === 'flat') discount = r2(Math.min(Math.max(discountValue, 0), subtotal));
  const taxable = r2(subtotal - discount);
  const rate = gstRate / 100;
  let tax, gross;
  if (gstInclusive) { gross = taxable; tax = r2(taxable - taxable / (1 + rate)); }
  else { tax = r2(taxable * rate); gross = r2(taxable + tax); }
  const total = Math.round(gross);
  return { subtotal, discount, tax, round_off: r2(total - gross), total };
}

export async function recalc(db, orderId) {
  const o = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  const lines = await db.all('SELECT price, qty, void FROM order_items WHERE order_id = ?', [orderId]);
  const s = await getSettings(db);
  const t = computeTotals(lines, {
    discountType: o.discount_type, discountValue: o.discount_value,
    gstRate: Number(s.gst_rate) || 0, gstInclusive: s.gst_inclusive === '1'
  });
  await db.run('UPDATE orders SET subtotal=@subtotal, discount=@discount, tax=@tax, round_off=@round_off, total=@total WHERE id=@id', { ...t, id: orderId });
  return t;
}

/** Reads an order; inside a transaction it also locks it, so two people cannot change the same bill at once. */
async function getOrderRow(db, id) {
  const o = await db.get(`SELECT * FROM orders WHERE id = ?${db.inTx ? ' FOR UPDATE' : ''}`, [id]);
  if (!o) throw new AppError('Order not found', 404);
  return o;
}

function mustBeEditable(o) {
  if (o.status === 'paid') throw new AppError('This bill is already settled');
  if (o.status === 'cancelled') throw new AppError('This order was cancelled');
}

const tableRow = (db, id) => db.get('SELECT t.*, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ? AND t.active = 1', [id]);

export async function getOrder(db, id) {
  const o = await getOrderRow(db, id);
  const [items, kots, payments, table, waiter] = await Promise.all([
    db.all(`SELECT oi.*, k.kot_no, k.status kot_status FROM order_items oi LEFT JOIN kots k ON k.id = oi.kot_id
      WHERE oi.order_id = ? ORDER BY oi.kot_id IS NULL, oi.kot_id, oi.id`, [id]),
    db.all('SELECT * FROM kots WHERE order_id = ? ORDER BY id', [id]),
    db.all('SELECT * FROM payments WHERE order_id = ? ORDER BY id', [id]),
    o.table_id ? db.get('SELECT t.id, t.name, t.capacity, a.name area, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ?', [o.table_id]) : null,
    o.waiter_id ? db.get('SELECT id, name FROM users WHERE id = ?', [o.waiter_id]) : null
  ]);
  return Object.assign(o, { items, kots, payments, table: table || null, waiter: waiter || null });
}

/** Open (unpaid) orders on a table, one per sub-table label (A, B, ...). */
export async function tableOrders(db, tableId) {
  const ids = await db.all(`SELECT id FROM orders WHERE table_id = ? AND status IN ('open','billed') ORDER BY sub_label`, [tableId]);
  return Promise.all(ids.map(r => getOrder(db, r.id)));
}

export async function tableBoard(db) {
  const [areas, tables, open] = await Promise.all([
    db.all('SELECT * FROM areas WHERE active = 1 ORDER BY sort, id'),
    db.all('SELECT * FROM tables WHERE active = 1 ORDER BY sort, id'),
    db.all(`SELECT o.id, o.table_id, o.sub_label, o.status, o.total, o.guests, o.created_at, u.name waiter,
        (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id = o.id AND void = 0) item_count,
        (SELECT COUNT(*) FROM order_items WHERE order_id = o.id AND void = 0 AND kot_id IS NULL) unsent
      FROM orders o LEFT JOIN users u ON u.id = o.waiter_id WHERE o.status IN ('open','billed') ORDER BY o.sub_label`)
  ]);
  return areas.map(a => ({
    ...a,
    tables: tables.filter(t => t.area_id === a.id).map(t => {
      const orders = open.filter(o => o.table_id === t.id);
      const status = !orders.length ? 'free' : orders.some(o => o.status === 'open') ? 'running' : 'billed';
      const started = orders.map(o => o.created_at).sort()[0] || null;
      return {
        ...t, status, orders, started,
        total: r2(orders.reduce((s, o) => s + o.total, 0)),
        guests: orders.reduce((s, o) => s + (o.guests || 0), 0) || null,
        waiter: orders[0]?.waiter || null
      };
    })
  }));
}

async function nextSubLabel(db, tableId) {
  const used = new Set((await db.all(`SELECT sub_label FROM orders WHERE table_id = ? AND status IN ('open','billed')`, [tableId])).map(r => r.sub_label));
  for (const c of 'ABCDEFGHIJ') if (!used.has(c)) return c;
  throw new AppError('Too many split bills on this table');
}

export function openOrder(db, { table_id, guests, waiter_id, created_by, split = false }) {
  return db.tx(async db => {
    // Lock the table so two waiters opening it at the same moment get the same order.
    const t = await db.get('SELECT t.*, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ? AND t.active = 1 FOR UPDATE OF t', [table_id]);
    if (!t) throw new AppError('Table not found', 404);
    const existing = await db.get(`SELECT id FROM orders WHERE table_id = ? AND status IN ('open','billed') ORDER BY sub_label LIMIT 1`, [table_id]);
    if (existing && !split) return getOrder(db, existing.id);
    const label = await nextSubLabel(db, table_id);
    const { id } = await db.get(`INSERT INTO orders (table_id, sub_label, type, guests, waiter_id, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [table_id, label, t.kind === 'parcel' ? 'parcel' : 'dine', guests || null, waiter_id || null, created_by || null]);
    return getOrder(db, id);
  });
}

/** First free parcel slot, so the cashier can start a takeaway in one tap. */
export async function openParcel(db, userId) {
  const t = await db.get(`SELECT t.id FROM tables t JOIN areas a ON a.id = t.area_id
    WHERE a.kind = 'parcel' AND a.active = 1 AND t.active = 1
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.table_id = t.id AND o.status IN ('open','billed'))
    ORDER BY a.sort, t.sort, t.id LIMIT 1`);
  if (!t) throw new AppError('All parcel slots are busy. Add more parcel slots in Settings.');
  return openOrder(db, { table_id: t.id, created_by: userId, waiter_id: userId });
}

export function addItems(db, orderId, lines) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    if (!Array.isArray(lines) || !lines.length) throw new AppError('No items to add');
    if (lines.length > 100) throw new AppError('Too many items at once');
    for (const l of lines) {
      const qty = Math.floor(Number(l.qty) || 1);
      if (qty < 1 || qty > 999) throw new AppError('Invalid quantity');
      if (!Number.isInteger(Number(l.item_id))) throw new AppError('Menu item not found', 404);
      const item = await db.get(`SELECT i.*, c.station FROM items i JOIN categories c ON c.id = i.category_id WHERE i.id = ? AND i.active = 1`, [Number(l.item_id)]);
      if (!item) throw new AppError('Menu item not found', 404);
      if (!item.available) throw new AppError(`${item.name} is marked out of stock`);
      const note = String(l.note || '').trim().slice(0, 200) || null, parcel = l.is_parcel ? 1 : 0;
      const same = await db.get(`SELECT id FROM order_items WHERE order_id = ? AND item_id = ? AND kot_id IS NULL AND void = 0
        AND COALESCE(note,'') = COALESCE(?::text, '') AND is_parcel = ?`, [orderId, item.id, note, parcel]);
      if (same) await db.run('UPDATE order_items SET qty = qty + ? WHERE id = ?', [qty, same.id]);
      else await db.run(`INSERT INTO order_items (order_id, item_id, name, category_id, station, price, qty, note, is_parcel)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [orderId, item.id, item.name, item.category_id, item.station, item.price, qty, note, parcel]);
    }
    if (o.status === 'billed') await db.run(`UPDATE orders SET status = 'open' WHERE id = ?`, [orderId]);
    await recalc(db, orderId);
    return getOrder(db, orderId);
  });
}

async function lineAndOrder(db, lineId) {
  const l0 = await db.get('SELECT order_id FROM order_items WHERE id = ?', [lineId]);
  if (!l0) throw new AppError('Line not found', 404);
  const o = await getOrderRow(db, l0.order_id); mustBeEditable(o);
  const l = await db.get('SELECT * FROM order_items WHERE id = ?', [lineId]);
  if (!l) throw new AppError('Line not found', 404);
  return { l, o };
}

/** Change an unsent line (qty / note). Lines already sent to the kitchen are voided instead. */
export function updateLine(db, lineId, { qty, note }) {
  return db.tx(async db => {
    const { l, o } = await lineAndOrder(db, lineId);
    if (l.kot_id) throw new AppError('Already sent to kitchen. Use "Void" to remove it.');
    if (qty !== undefined) {
      const q = Math.floor(Number(qty));
      if (!(q >= 0 && q <= 999)) throw new AppError('Invalid quantity');
      if (q === 0) await db.run('DELETE FROM order_items WHERE id = ?', [lineId]);
      else await db.run('UPDATE order_items SET qty = ? WHERE id = ?', [q, lineId]);
    }
    if (note !== undefined && qty !== 0) await db.run('UPDATE order_items SET note = ? WHERE id = ?', [String(note || '').trim().slice(0, 200) || null, lineId]);
    await recalc(db, o.id);
    return getOrder(db, o.id);
  });
}

export function voidLine(db, lineId, reason) {
  return db.tx(async db => {
    const { o } = await lineAndOrder(db, lineId);
    if (!reason || !reason.trim()) throw new AppError('Give a reason for the void');
    await db.run('UPDATE order_items SET void = 1, void_reason = ? WHERE id = ?', [reason.trim(), lineId]);
    await recalc(db, o.id);
    return getOrder(db, o.id);
  });
}

export function sendKot(db, orderId, userId, note) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    const pending = await db.all('SELECT id FROM order_items WHERE order_id = ? AND kot_id IS NULL AND void = 0', [orderId]);
    if (!pending.length) throw new AppError('Nothing new to send to the kitchen');
    const kotNo = await nextCounter(db, 'kot');
    const { id: kotId } = await db.get('INSERT INTO kots (order_id, kot_no, note, created_by) VALUES (?, ?, ?, ?) RETURNING id', [orderId, kotNo, (note || '').trim() || null, userId]);
    await db.run('UPDATE order_items SET kot_id = ? WHERE order_id = ? AND kot_id IS NULL AND void = 0', [kotId, orderId]);
    if (o.status === 'billed') await db.run(`UPDATE orders SET status = 'open' WHERE id = ?`, [orderId]);
    return { order: await getOrder(db, orderId), kot: await getKot(db, kotId) };
  });
}

const INFO_FIELDS = ['guests', 'customer_name', 'customer_phone', 'note', 'waiter_id'];
export function updateOrderInfo(db, orderId, patch) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    for (const k of INFO_FIELDS) if (k in patch) await db.run(`UPDATE orders SET ${k} = ? WHERE id = ?`, [patch[k] === '' ? null : patch[k], orderId]);
    return getOrder(db, orderId);
  });
}

export function setDiscount(db, orderId, { type, value }) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    const v = Number(value) || 0;
    if (!['flat', 'percent', null, undefined, ''].includes(type)) throw new AppError('Invalid discount type');
    if (v < 0 || (type === 'percent' && v > 100)) throw new AppError('Invalid discount');
    await db.run('UPDATE orders SET discount_type = ?, discount_value = ? WHERE id = ?', [v ? type : null, v ? v : 0, orderId]);
    await recalc(db, orderId);
    return getOrder(db, orderId);
  });
}

/** Print bill: sends any unsent items to the kitchen, gives a bill number, marks the table "bill printed". */
export function billOrder(db, orderId, userId) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    const live = (await db.get('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND void = 0', [orderId])).n;
    if (!live) throw new AppError('Add items before printing the bill');
    let kot = null;
    if ((await db.get('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND kot_id IS NULL AND void = 0', [orderId])).n) kot = (await sendKot(db, orderId, userId)).kot;
    await recalc(db, orderId);
    if (!o.bill_no) await db.run('UPDATE orders SET bill_no = ? WHERE id = ?', [await nextCounter(db, 'bill'), orderId]);
    await db.run(`UPDATE orders SET status = 'billed', billed_at = ${NOW_SQL} WHERE id = ?`, [orderId]);
    return { order: await getOrder(db, orderId), kot };
  });
}

export function settleOrder(db, orderId, payments, userId) {
  return db.tx(async db => {
    let o = await getOrderRow(db, orderId); mustBeEditable(o);
    if (!Array.isArray(payments) || !payments.length || payments.length > 5) throw new AppError('Choose a payment method');
    let kot = null;
    if (o.status === 'open') kot = (await billOrder(db, orderId, userId)).kot;
    o = await getOrderRow(db, orderId);
    let paid = 0;
    const rows = payments.map(p => {
      if (!['cash', 'upi', 'card'].includes(p.mode)) throw new AppError('Invalid payment method');
      const amount = r2(Number(p.amount));
      if (!(amount > 0)) throw new AppError('Invalid payment amount');
      let tendered = null, change = 0;
      if (p.mode === 'cash' && p.tendered != null && p.tendered !== '') {
        tendered = r2(Number(p.tendered));
        if (!(tendered >= amount)) throw new AppError('Cash received is less than the amount');
        change = r2(tendered - amount);
      }
      paid += amount;
      return { mode: p.mode, amount, tendered, change };
    });
    if (Math.abs(r2(paid) - o.total) > 0.009) throw new AppError(`Payments add up to ₹${r2(paid)} but the bill is ₹${o.total}`);
    for (const p of rows)
      await db.run('INSERT INTO payments (order_id, mode, amount, tendered, change_due, user_id) VALUES (?, ?, ?, ?, ?, ?)', [orderId, p.mode, p.amount, p.tendered, p.change, userId]);
    await db.run(`UPDATE orders SET status = 'paid', paid_at = ${NOW_SQL} WHERE id = ?`, [orderId]);
    return { order: await getOrder(db, orderId), kot };
  });
}

export function cancelOrder(db, orderId, reason, canVoid) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    const sent = (await db.get('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND kot_id IS NOT NULL AND void = 0', [orderId])).n;
    if (sent && !canVoid) throw new AppError('Items were already sent to the kitchen. Ask a manager to cancel.', 403);
    if (sent && !(reason || '').trim()) throw new AppError('Give a reason for cancelling');
    await db.run(`UPDATE orders SET status = 'cancelled', cancel_reason = ? WHERE id = ?`, [(reason || '').trim() || null, orderId]);
    await db.run(`UPDATE kots SET status = 'served' WHERE order_id = ? AND status != 'served'`, [orderId]);
    return getOrderRow(db, orderId);
  });
}

export function moveOrder(db, orderId, toTableId) {
  return db.tx(async db => {
    const o = await getOrderRow(db, orderId); mustBeEditable(o);
    const t = await tableRow(db, toTableId);
    if (!t) throw new AppError('Table not found', 404);
    if (t.id === o.table_id) return getOrder(db, orderId);
    await db.run('UPDATE orders SET table_id = ?, sub_label = ?, type = ? WHERE id = ?', [t.id, await nextSubLabel(db, t.id), t.kind === 'parcel' ? 'parcel' : 'dine', orderId]);
    return getOrder(db, orderId);
  });
}

/* ---------- kitchen ---------- */
const KOT_SQL = `SELECT k.*, o.table_id, o.sub_label, o.type, t.name table_name, a.name area, u.name created_by_name
  FROM kots k JOIN orders o ON o.id = k.order_id LEFT JOIN tables t ON t.id = o.table_id LEFT JOIN areas a ON a.id = t.area_id
  LEFT JOIN users u ON u.id = k.created_by`;
const KOT_ITEMS = 'SELECT id, kot_id, name, qty, note, is_parcel, void, station FROM order_items';

export async function getKot(db, kotId) {
  const k = await db.get(`${KOT_SQL} WHERE k.id = ?`, [kotId]);
  if (!k) throw new AppError('KOT not found', 404);
  k.items = await db.all(`${KOT_ITEMS} WHERE kot_id = ? ORDER BY id`, [kotId]);
  return k;
}

export async function activeKots(db) {
  const kots = await db.all(`${KOT_SQL} WHERE k.status != 'served' AND o.status != 'cancelled' ORDER BY k.id`);
  if (!kots.length) return [];
  const items = await db.all(`${KOT_ITEMS} WHERE kot_id IN (${kots.map(() => '?').join(',')}) ORDER BY id`, kots.map(k => k.id));
  for (const k of kots) k.items = items.filter(i => i.kot_id === k.id);
  return kots.filter(k => k.items.some(i => !i.void));
}

export async function setKotStatus(db, kotId, status) {
  if (!['new', 'preparing', 'ready', 'served'].includes(status)) throw new AppError('Invalid status');
  await getKot(db, kotId);
  await db.run(`UPDATE kots SET status = ?::text, ready_at = CASE WHEN ?::text = 'ready' THEN ${NOW_SQL} ELSE ready_at END WHERE id = ?`, [status, status, kotId]);
  return getKot(db, kotId);
}
