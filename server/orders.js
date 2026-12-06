import { nextCounter, getSettings } from './db.js';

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

export function recalc(db, orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const lines = db.prepare('SELECT price, qty, void FROM order_items WHERE order_id = ?').all(orderId);
  const s = getSettings(db);
  const t = computeTotals(lines, {
    discountType: o.discount_type, discountValue: o.discount_value,
    gstRate: Number(s.gst_rate) || 0, gstInclusive: s.gst_inclusive === '1'
  });
  db.prepare('UPDATE orders SET subtotal=@subtotal, discount=@discount, tax=@tax, round_off=@round_off, total=@total WHERE id=@id')
    .run({ ...t, id: orderId });
  return t;
}

function getOrderRow(db, id) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!o) throw new AppError('Order not found', 404);
  return o;
}

function mustBeEditable(o) {
  if (o.status === 'paid') throw new AppError('This bill is already settled');
  if (o.status === 'cancelled') throw new AppError('This order was cancelled');
}

export function getOrder(db, id) {
  const o = getOrderRow(db, id);
  o.items = db.prepare(`SELECT oi.*, k.kot_no, k.status kot_status FROM order_items oi LEFT JOIN kots k ON k.id = oi.kot_id
    WHERE oi.order_id = ? ORDER BY oi.kot_id IS NULL, oi.kot_id, oi.id`).all(id);
  o.kots = db.prepare('SELECT * FROM kots WHERE order_id = ? ORDER BY id').all(id);
  o.payments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id').all(id);
  o.table = o.table_id ? db.prepare(`SELECT t.id, t.name, t.capacity, a.name area, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ?`).get(o.table_id) : null;
  o.waiter = o.waiter_id ? db.prepare('SELECT id, name FROM users WHERE id = ?').get(o.waiter_id) : null;
  return o;
}

/** Open (unpaid) orders on a table, one per sub-table label (A, B, ...). */
export function tableOrders(db, tableId) {
  return db.prepare(`SELECT id FROM orders WHERE table_id = ? AND status IN ('open','billed') ORDER BY sub_label`).all(tableId).map(r => getOrder(db, r.id));
}

export function tableBoard(db) {
  const areas = db.prepare('SELECT * FROM areas WHERE active = 1 ORDER BY sort, id').all();
  const tables = db.prepare('SELECT * FROM tables WHERE active = 1 ORDER BY sort, id').all();
  const open = db.prepare(`SELECT o.id, o.table_id, o.sub_label, o.status, o.total, o.guests, o.created_at, u.name waiter,
      (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id = o.id AND void = 0) item_count,
      (SELECT COUNT(*) FROM order_items WHERE order_id = o.id AND void = 0 AND kot_id IS NULL) unsent
    FROM orders o LEFT JOIN users u ON u.id = o.waiter_id WHERE o.status IN ('open','billed') ORDER BY o.sub_label`).all();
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

function nextSubLabel(db, tableId) {
  const used = new Set(db.prepare(`SELECT sub_label FROM orders WHERE table_id = ? AND status IN ('open','billed')`).all(tableId).map(r => r.sub_label));
  for (const c of 'ABCDEFGHIJ') if (!used.has(c)) return c;
  throw new AppError('Too many split bills on this table');
}

export function openOrder(db, { table_id, guests, waiter_id, created_by, split = false }) {
  return db.transaction(() => {
    const t = db.prepare('SELECT t.*, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ? AND t.active = 1').get(table_id);
    if (!t) throw new AppError('Table not found', 404);
    const existing = db.prepare(`SELECT id FROM orders WHERE table_id = ? AND status IN ('open','billed') ORDER BY sub_label LIMIT 1`).get(table_id);
    if (existing && !split) return getOrder(db, existing.id);
    const label = nextSubLabel(db, table_id);
    const id = db.prepare(`INSERT INTO orders (table_id, sub_label, type, guests, waiter_id, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(table_id, label, t.kind === 'parcel' ? 'parcel' : 'dine', guests || null, waiter_id || null, created_by || null).lastInsertRowid;
    return getOrder(db, id);
  })();
}

/** First free parcel slot, so the cashier can start a takeaway in one tap. */
export function openParcel(db, userId) {
  const t = db.prepare(`SELECT t.id FROM tables t JOIN areas a ON a.id = t.area_id
    WHERE a.kind = 'parcel' AND a.active = 1 AND t.active = 1
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.table_id = t.id AND o.status IN ('open','billed'))
    ORDER BY a.sort, t.sort, t.id LIMIT 1`).get();
  if (!t) throw new AppError('All parcel slots are busy. Add more parcel slots in Settings.');
  return openOrder(db, { table_id: t.id, created_by: userId, waiter_id: userId });
}

export function addItems(db, orderId, lines) {
  return db.transaction(() => {
    const o = getOrderRow(db, orderId); mustBeEditable(o);
    if (!Array.isArray(lines) || !lines.length) throw new AppError('No items to add');
    for (const l of lines) {
      const qty = Math.floor(Number(l.qty) || 1);
      if (qty < 1 || qty > 999) throw new AppError('Invalid quantity');
      const item = db.prepare(`SELECT i.*, c.station FROM items i JOIN categories c ON c.id = i.category_id WHERE i.id = ? AND i.active = 1`).get(l.item_id);
      if (!item) throw new AppError('Menu item not found', 404);
      if (!item.available) throw new AppError(`${item.name} is marked out of stock`);
      const note = (l.note || '').trim() || null, parcel = l.is_parcel ? 1 : 0;
      const same = db.prepare(`SELECT id FROM order_items WHERE order_id = ? AND item_id = ? AND kot_id IS NULL AND void = 0
        AND COALESCE(note,'') = COALESCE(?, '') AND is_parcel = ?`).get(orderId, item.id, note, parcel);
      if (same) db.prepare('UPDATE order_items SET qty = qty + ? WHERE id = ?').run(qty, same.id);
      else db.prepare(`INSERT INTO order_items (order_id, item_id, name, category_id, station, price, qty, note, is_parcel)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(orderId, item.id, item.name, item.category_id, item.station, item.price, qty, note, parcel);
    }
    if (o.status === 'billed') db.prepare(`UPDATE orders SET status = 'open' WHERE id = ?`).run(orderId);
    recalc(db, orderId);
    return getOrder(db, orderId);
  })();
}

/** Change an unsent line (qty / note). Lines already sent to the kitchen are voided instead. */
export function updateLine(db, lineId, { qty, note }) {
  return db.transaction(() => {
    const l = db.prepare('SELECT * FROM order_items WHERE id = ?').get(lineId);
    if (!l) throw new AppError('Line not found', 404);
    const o = getOrderRow(db, l.order_id); mustBeEditable(o);
    if (l.kot_id) throw new AppError('Already sent to kitchen. Use "Void" to remove it.');
    if (qty !== undefined) {
      const q = Math.floor(Number(qty));
      if (!(q >= 0 && q <= 999)) throw new AppError('Invalid quantity');
      if (q === 0) db.prepare('DELETE FROM order_items WHERE id = ?').run(lineId);
      else db.prepare('UPDATE order_items SET qty = ? WHERE id = ?').run(q, lineId);
    }
    if (note !== undefined && qty !== 0) db.prepare('UPDATE order_items SET note = ? WHERE id = ?').run((note || '').trim() || null, lineId);
    recalc(db, o.id);
    return getOrder(db, o.id);
  })();
}

export function voidLine(db, lineId, reason) {
  return db.transaction(() => {
    const l = db.prepare('SELECT * FROM order_items WHERE id = ?').get(lineId);
    if (!l) throw new AppError('Line not found', 404);
    const o = getOrderRow(db, l.order_id); mustBeEditable(o);
    if (!reason || !reason.trim()) throw new AppError('Give a reason for the void');
    db.prepare('UPDATE order_items SET void = 1, void_reason = ? WHERE id = ?').run(reason.trim(), lineId);
    recalc(db, o.id);
    return getOrder(db, o.id);
  })();
}

export function sendKot(db, orderId, userId, note) {
  return db.transaction(() => {
    const o = getOrderRow(db, orderId); mustBeEditable(o);
    const pending = db.prepare('SELECT id FROM order_items WHERE order_id = ? AND kot_id IS NULL AND void = 0').all(orderId);
    if (!pending.length) throw new AppError('Nothing new to send to the kitchen');
    const kotNo = nextCounter(db, 'kot');
    const kotId = db.prepare('INSERT INTO kots (order_id, kot_no, note, created_by) VALUES (?, ?, ?, ?)').run(orderId, kotNo, (note || '').trim() || null, userId).lastInsertRowid;
    db.prepare('UPDATE order_items SET kot_id = ? WHERE order_id = ? AND kot_id IS NULL AND void = 0').run(kotId, orderId);
    if (o.status === 'billed') db.prepare(`UPDATE orders SET status = 'open' WHERE id = ?`).run(orderId);
    return { order: getOrder(db, orderId), kot: getKot(db, kotId) };
  })();
}

export function updateOrderInfo(db, orderId, patch) {
  const o = getOrderRow(db, orderId); mustBeEditable(o);
  const allowed = ['guests', 'customer_name', 'customer_phone', 'note', 'waiter_id'];
  for (const k of allowed) if (k in patch) db.prepare(`UPDATE orders SET ${k} = ? WHERE id = ?`).run(patch[k] === '' ? null : patch[k], orderId);
  return getOrder(db, orderId);
}

export function setDiscount(db, orderId, { type, value }) {
  const o = getOrderRow(db, orderId); mustBeEditable(o);
  const v = Number(value) || 0;
  if (!['flat', 'percent', null, undefined, ''].includes(type)) throw new AppError('Invalid discount type');
  if (v < 0 || (type === 'percent' && v > 100)) throw new AppError('Invalid discount');
  db.prepare('UPDATE orders SET discount_type = ?, discount_value = ? WHERE id = ?').run(v ? type : null, v ? v : 0, orderId);
  recalc(db, orderId);
  return getOrder(db, orderId);
}

/** Print bill: sends any unsent items to the kitchen, gives a bill number, marks the table "bill printed". */
export function billOrder(db, orderId, userId) {
  return db.transaction(() => {
    const o = getOrderRow(db, orderId); mustBeEditable(o);
    const live = db.prepare('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND void = 0').get(orderId).n;
    if (!live) throw new AppError('Add items before printing the bill');
    let kot = null;
    if (db.prepare('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND kot_id IS NULL AND void = 0').get(orderId).n) kot = sendKot(db, orderId, userId).kot;
    recalc(db, orderId);
    if (!o.bill_no) db.prepare('UPDATE orders SET bill_no = ? WHERE id = ?').run(nextCounter(db, 'bill'), orderId);
    db.prepare(`UPDATE orders SET status = 'billed', billed_at = datetime('now','localtime') WHERE id = ?`).run(orderId);
    return { order: getOrder(db, orderId), kot };
  })();
}

export function settleOrder(db, orderId, payments, userId) {
  return db.transaction(() => {
    let o = getOrderRow(db, orderId); mustBeEditable(o);
    let kot = null;
    if (o.status === 'open') kot = billOrder(db, orderId, userId).kot;
    o = getOrderRow(db, orderId);
    if (!Array.isArray(payments) || !payments.length) throw new AppError('Choose a payment method');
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
    const ins = db.prepare('INSERT INTO payments (order_id, mode, amount, tendered, change_due, user_id) VALUES (?, ?, ?, ?, ?, ?)');
    for (const p of rows) ins.run(orderId, p.mode, p.amount, p.tendered, p.change, userId);
    db.prepare(`UPDATE orders SET status = 'paid', paid_at = datetime('now','localtime') WHERE id = ?`).run(orderId);
    return { order: getOrder(db, orderId), kot };
  })();
}

export function cancelOrder(db, orderId, reason, canVoid) {
  return db.transaction(() => {
    const o = getOrderRow(db, orderId); mustBeEditable(o);
    const sent = db.prepare('SELECT COUNT(*) n FROM order_items WHERE order_id = ? AND kot_id IS NOT NULL AND void = 0').get(orderId).n;
    if (sent && !canVoid) throw new AppError('Items were already sent to the kitchen. Ask a manager to cancel.', 403);
    if (sent && !(reason || '').trim()) throw new AppError('Give a reason for cancelling');
    db.prepare(`UPDATE orders SET status = 'cancelled', cancel_reason = ? WHERE id = ?`).run((reason || '').trim() || null, orderId);
    db.prepare(`UPDATE kots SET status = 'served' WHERE order_id = ? AND status != 'served'`).run(orderId);
    return getOrderRow(db, orderId);
  })();
}

export function moveOrder(db, orderId, toTableId) {
  return db.transaction(() => {
    const o = getOrderRow(db, orderId); mustBeEditable(o);
    const t = db.prepare('SELECT t.*, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ? AND t.active = 1').get(toTableId);
    if (!t) throw new AppError('Table not found', 404);
    if (t.id === o.table_id) return getOrder(db, orderId);
    db.prepare('UPDATE orders SET table_id = ?, sub_label = ?, type = ? WHERE id = ?').run(t.id, nextSubLabel(db, t.id), t.kind === 'parcel' ? 'parcel' : 'dine', orderId);
    return getOrder(db, orderId);
  })();
}

/* ---------- kitchen ---------- */
export function getKot(db, kotId) {
  const k = db.prepare(`SELECT k.*, o.table_id, o.sub_label, o.type, t.name table_name, a.name area, u.name created_by_name
    FROM kots k JOIN orders o ON o.id = k.order_id LEFT JOIN tables t ON t.id = o.table_id LEFT JOIN areas a ON a.id = t.area_id
    LEFT JOIN users u ON u.id = k.created_by WHERE k.id = ?`).get(kotId);
  if (!k) throw new AppError('KOT not found', 404);
  k.items = db.prepare('SELECT id, name, qty, note, is_parcel, void, station FROM order_items WHERE kot_id = ? ORDER BY id').all(kotId);
  return k;
}

export function activeKots(db) {
  const ids = db.prepare(`SELECT k.id FROM kots k JOIN orders o ON o.id = k.order_id
    WHERE k.status != 'served' AND o.status != 'cancelled' ORDER BY k.id`).all();
  return ids.map(r => getKot(db, r.id)).filter(k => k.items.some(i => !i.void));
}

export function setKotStatus(db, kotId, status) {
  if (!['new', 'preparing', 'ready', 'served'].includes(status)) throw new AppError('Invalid status');
  getKot(db, kotId);
  db.prepare(`UPDATE kots SET status = ?, ready_at = CASE WHEN ? = 'ready' THEN datetime('now','localtime') ELSE ready_at END WHERE id = ?`).run(status, status, kotId);
  return getKot(db, kotId);
}
