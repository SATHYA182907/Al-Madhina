import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { backupDir, backupNow, copyDb, listBackups } from './backup.js';
import { authMiddleware, requirePerm, login, can, hashPin, ROLES } from './auth.js';
import { getSettings, DEFAULT_SETTINGS } from './db.js';
import * as O from './orders.js';
import { dashboard, report, localDate } from './reports.js';

const { AppError } = O;

/**
 * Builds the HTTP API. `notify(event, payload)` pushes live updates to connected screens.
 */
export function createApp(db, notify = () => {}) {
  const app = express();
  app.use(express.json({ limit: '200kb' }));

  const changed = (orderId) => { notify('board'); notify('kots'); if (orderId) notify('order', { id: orderId }); };
  const num = v => { const n = Number(v); if (!Number.isFinite(n)) throw new AppError('Invalid number'); return n; };
  const text = (v, max = 120) => { const s = String(v ?? '').trim(); if (s.length > max) throw new AppError('Text is too long'); return s; };

  /* ---------- public ---------- */
  app.get('/api/auth/staff', (req, res) => {
    const s = getSettings(db);
    res.json({
      restaurant: { name: s.restaurant_name, tagline: s.tagline },
      staff: db.prepare('SELECT id, name, role FROM users WHERE active = 1 ORDER BY CASE role WHEN \'admin\' THEN 0 WHEN \'manager\' THEN 1 WHEN \'cashier\' THEN 2 WHEN \'waiter\' THEN 3 ELSE 4 END, name').all()
    });
  });
  app.post('/api/auth/login', (req, res) => {
    const r = login(db, Number(req.body.user_id), String(req.body.pin || ''));
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json({ ...r, permissions: ROLES[r.user.role] });
  });

  /* ---------- everything below needs a login ---------- */
  app.use('/api', authMiddleware(db));
  app.get('/api/auth/me', (req, res) => res.json({ user: req.user, permissions: ROLES[req.user.role] }));
  app.post('/api/auth/logout', (req, res) => { db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token); res.json({ ok: true }); });

  app.get('/api/settings', (req, res) => res.json(getSettings(db)));
  app.put('/api/settings', requirePerm('settings'), (req, res) => {
    const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in req.body) up.run(k, text(req.body[k], 300));
    const rate = Number(getSettings(db).gst_rate);
    if (!(rate >= 0 && rate <= 28)) { up.run('gst_rate', '5'); throw new AppError('GST rate must be between 0 and 28'); }
    res.json(getSettings(db));
  });

  /* ---------- menu ---------- */
  app.get('/api/menu', (req, res) => {
    const all = req.query.all === '1';
    res.json({
      categories: db.prepare(`SELECT * FROM categories ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all(),
      items: db.prepare(`SELECT * FROM items ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all()
    });
  });
  app.post('/api/categories', requirePerm('menu'), (req, res) => {
    const name = text(req.body.name); if (!name) throw new AppError('Name is required');
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM categories').get().s;
    const id = db.prepare('INSERT INTO categories (name, station, sort) VALUES (?, ?, ?)').run(name, text(req.body.station) || 'kitchen', sort).lastInsertRowid;
    notify('menu'); res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
  });
  app.put('/api/categories/:id', requirePerm('menu'), (req, res) => {
    const c = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id); if (!c) throw new AppError('Not found', 404);
    const n = { ...c, ...req.body };
    db.prepare('UPDATE categories SET name = ?, station = ?, sort = ?, active = ? WHERE id = ?').run(text(n.name) || c.name, text(n.station) || 'kitchen', num(n.sort), n.active ? 1 : 0, c.id);
    notify('menu'); res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(c.id));
  });
  const itemFields = (b, old = {}) => {
    const n = { ...old, ...b };
    const r = { category_id: num(n.category_id), name: text(n.name), code: text(n.code, 20) || null, price: num(n.price), is_veg: n.is_veg ? 1 : 0,
      description: text(n.description, 200) || null, sort: num(n.sort ?? 0), active: n.active === undefined ? 1 : n.active ? 1 : 0, available: n.available === undefined ? 1 : n.available ? 1 : 0 };
    if (!r.name) throw new AppError('Name is required');
    if (!(r.price >= 0)) throw new AppError('Price must be 0 or more');
    if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(r.category_id)) throw new AppError('Choose a category');
    return r;
  };
  app.post('/api/items', requirePerm('menu'), (req, res) => {
    const f = itemFields(req.body);
    const id = db.prepare(`INSERT INTO items (category_id, name, code, price, is_veg, description, sort, active, available)
      VALUES (@category_id, @name, @code, @price, @is_veg, @description, @sort, @active, @available)`).run(f).lastInsertRowid;
    notify('menu'); res.json(db.prepare('SELECT * FROM items WHERE id = ?').get(id));
  });
  app.put('/api/items/:id', requirePerm('menu'), (req, res) => {
    const old = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id); if (!old) throw new AppError('Not found', 404);
    const f = itemFields(req.body, old);
    db.prepare(`UPDATE items SET category_id=@category_id, name=@name, code=@code, price=@price, is_veg=@is_veg, description=@description,
      sort=@sort, active=@active, available=@available WHERE id=@id`).run({ ...f, id: old.id });
    notify('menu'); res.json(db.prepare('SELECT * FROM items WHERE id = ?').get(old.id));
  });
  // Cashiers can mark a dish out of stock during service.
  app.patch('/api/items/:id/available', requirePerm('settle'), (req, res) => {
    db.prepare('UPDATE items SET available = ? WHERE id = ?').run(req.body.available ? 1 : 0, req.params.id);
    notify('menu'); res.json(db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id));
  });

  /* ---------- tables & orders ---------- */
  app.get('/api/tables/board', requirePerm('tables'), (req, res) => res.json(O.tableBoard(db)));
  app.get('/api/tables/:id/orders', requirePerm('order'), (req, res) => {
    const t = db.prepare('SELECT t.*, a.name area, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ?').get(req.params.id);
    if (!t) throw new AppError('Table not found', 404);
    res.json({ table: t, orders: O.tableOrders(db, t.id) });
  });
  app.post('/api/tables/:id/open', requirePerm('order'), (req, res) => {
    const o = O.openOrder(db, { table_id: Number(req.params.id), guests: req.body.guests ? num(req.body.guests) : null, split: !!req.body.split,
      waiter_id: req.user.role === 'waiter' ? req.user.id : (req.body.waiter_id || null), created_by: req.user.id });
    changed(o.id); res.json(o);
  });
  app.post('/api/parcel', requirePerm('order'), (req, res) => { const o = O.openParcel(db, req.user.id); changed(o.id); res.json(o); });

  app.get('/api/orders', requirePerm('orders'), (req, res) => {
    const date = req.query.date || null;
    const status = ['open', 'billed', 'paid', 'cancelled'].includes(req.query.status) ? req.query.status : null;
    const rows = db.prepare(`SELECT o.*, t.name table_name, u.name waiter,
        (SELECT GROUP_CONCAT(DISTINCT mode) FROM payments WHERE order_id = o.id) modes,
        (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id = o.id AND void = 0) item_count
      FROM orders o LEFT JOIN tables t ON t.id = o.table_id LEFT JOIN users u ON u.id = o.waiter_id
      WHERE (@date IS NULL OR substr(COALESCE(o.paid_at, o.created_at),1,10) = @date) AND (@status IS NULL OR o.status = @status)
        AND (@q IS NULL OR CAST(o.bill_no AS TEXT) = @q OR o.customer_phone LIKE '%' || @q || '%' OR t.name = @q)
      ORDER BY o.id DESC LIMIT 300`).all({ date, status, q: req.query.q ? String(req.query.q).trim() : null });
    res.json(rows);
  });
  app.get('/api/orders/:id', requirePerm('order'), (req, res) => res.json(O.getOrder(db, Number(req.params.id))));
  app.post('/api/orders/:id/items', requirePerm('order'), (req, res) => { const o = O.addItems(db, Number(req.params.id), req.body.items); changed(o.id); res.json(o); });
  app.patch('/api/lines/:id', requirePerm('order'), (req, res) => { const o = O.updateLine(db, Number(req.params.id), req.body); changed(o.id); res.json(o); });
  app.post('/api/lines/:id/void', requirePerm('void'), (req, res) => { const o = O.voidLine(db, Number(req.params.id), text(req.body.reason, 200)); changed(o.id); res.json(o); });
  app.post('/api/orders/:id/kot', requirePerm('order'), (req, res) => {
    const r = O.sendKot(db, Number(req.params.id), req.user.id, text(req.body.note, 200)); changed(r.order.id); notify('kot:new', r.kot); res.json(r);
  });
  app.patch('/api/orders/:id', requirePerm('order'), (req, res) => {
    const b = req.body, patch = {};
    if ('guests' in b) patch.guests = b.guests ? num(b.guests) : null;
    if ('customer_name' in b) patch.customer_name = text(b.customer_name, 80);
    if ('customer_phone' in b) { patch.customer_phone = text(b.customer_phone, 15); if (patch.customer_phone && !/^[+\d\s-]{6,15}$/.test(patch.customer_phone)) throw new AppError('Invalid phone number'); }
    if ('note' in b) patch.note = text(b.note, 200);
    if ('waiter_id' in b) patch.waiter_id = b.waiter_id ? num(b.waiter_id) : null;
    const o = O.updateOrderInfo(db, Number(req.params.id), patch); changed(o.id); res.json(o);
  });
  app.post('/api/orders/:id/discount', requirePerm('settle'), (req, res) => { const o = O.setDiscount(db, Number(req.params.id), req.body); changed(o.id); res.json(o); });
  app.post('/api/orders/:id/bill', requirePerm('settle'), (req, res) => {
    const r = O.billOrder(db, Number(req.params.id), req.user.id); changed(r.order.id); if (r.kot) notify('kot:new', r.kot); res.json(r);
  });
  app.post('/api/orders/:id/settle', requirePerm('settle'), (req, res) => {
    const r = O.settleOrder(db, Number(req.params.id), req.body.payments, req.user.id); changed(r.order.id); if (r.kot) notify('kot:new', r.kot); res.json(r);
  });
  app.post('/api/orders/:id/cancel', requirePerm('order'), (req, res) => {
    const o = O.cancelOrder(db, Number(req.params.id), text(req.body.reason, 200), can(req.user, 'void')); changed(o.id); res.json(o);
  });
  app.post('/api/orders/:id/move', requirePerm('order'), (req, res) => { const o = O.moveOrder(db, Number(req.params.id), num(req.body.table_id)); changed(o.id); res.json(o); });

  /* ---------- kitchen ---------- */
  const kitchenOrWaiter = (req, res, next) => (can(req.user, 'kitchen') || can(req.user, 'order') ? next() : res.status(403).json({ error: 'Not allowed for your role' }));
  app.get('/api/kots', kitchenOrWaiter, (req, res) => res.json(O.activeKots(db)));
  app.get('/api/kots/:id', kitchenOrWaiter, (req, res) => res.json(O.getKot(db, Number(req.params.id))));
  app.patch('/api/kots/:id', kitchenOrWaiter, (req, res) => {
    const k = O.setKotStatus(db, Number(req.params.id), req.body.status);
    notify('kots'); notify('order', { id: k.order_id }); if (k.status === 'ready') notify('kot:ready', k);
    res.json(k);
  });

  /* ---------- reports ---------- */
  app.get('/api/dashboard', requirePerm('dashboard'), (req, res) => res.json(dashboard(db, req.query)));
  app.get('/api/reports/:type', (req, res, next) => {
    // Cashiers may see the day-close report only.
    if (req.params.type === 'dayclose' ? can(req.user, 'settle') : can(req.user, 'reports')) return next();
    res.status(403).json({ error: 'Not allowed for your role' });
  }, (req, res) => res.json(report(db, req.params.type, req.query)));

  /* ---------- expenses ---------- */
  app.get('/api/expenses', requirePerm('expenses'), (req, res) => {
    const date = req.query.date || null;
    res.json(db.prepare(`SELECT e.*, u.name added_by FROM expenses e LEFT JOIN users u ON u.id = e.user_id WHERE (@date IS NULL OR e.date = @date) ORDER BY e.date DESC, e.id DESC LIMIT 300`).all({ date }));
  });
  app.post('/api/expenses', requirePerm('expenses'), (req, res) => {
    const amount = num(req.body.amount), category = text(req.body.category, 60), date = text(req.body.date, 10);
    if (!(amount > 0)) throw new AppError('Amount must be more than 0');
    if (!category) throw new AppError('Choose a category');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('Invalid date');
    const id = db.prepare('INSERT INTO expenses (date, category, amount, note, user_id) VALUES (?, ?, ?, ?, ?)').run(date, category, amount, text(req.body.note, 200) || null, req.user.id).lastInsertRowid;
    res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(id));
  });
  app.delete('/api/expenses/:id', requirePerm('expenses'), (req, res) => {
    if (!can(req.user, 'void')) throw new AppError('Only a manager can delete expenses', 403);
    db.prepare('DELETE FROM expenses WHERE id = ?').run(req.params.id); res.json({ ok: true });
  });

  /* ---------- floor setup (areas & tables) ---------- */
  app.get('/api/areas', requirePerm('settings'), (req, res) => res.json({
    areas: db.prepare('SELECT * FROM areas ORDER BY sort, id').all(), tables: db.prepare('SELECT * FROM tables ORDER BY sort, id').all()
  }));
  app.post('/api/areas', requirePerm('settings'), (req, res) => {
    const name = text(req.body.name, 40); if (!name) throw new AppError('Name is required');
    const kind = req.body.kind === 'parcel' ? 'parcel' : 'dine';
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM areas').get().s;
    res.json({ id: db.prepare('INSERT INTO areas (name, kind, sort) VALUES (?, ?, ?)').run(name, kind, sort).lastInsertRowid }); notify('board');
  });
  app.put('/api/areas/:id', requirePerm('settings'), (req, res) => {
    const a = db.prepare('SELECT * FROM areas WHERE id = ?').get(req.params.id); if (!a) throw new AppError('Not found', 404);
    const n = { ...a, ...req.body };
    db.prepare('UPDATE areas SET name = ?, kind = ?, sort = ?, active = ? WHERE id = ?').run(text(n.name, 40) || a.name, n.kind === 'parcel' ? 'parcel' : 'dine', num(n.sort), n.active ? 1 : 0, a.id);
    notify('board'); res.json({ ok: true });
  });
  app.post('/api/tables', requirePerm('settings'), (req, res) => {
    const name = text(req.body.name, 20); if (!name) throw new AppError('Name is required');
    const area = db.prepare('SELECT id FROM areas WHERE id = ?').get(req.body.area_id); if (!area) throw new AppError('Choose an area');
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM tables WHERE area_id = ?').get(area.id).s;
    res.json({ id: db.prepare('INSERT INTO tables (area_id, name, capacity, sort) VALUES (?, ?, ?, ?)').run(area.id, name, Math.max(1, num(req.body.capacity || 4)), sort).lastInsertRowid });
    notify('board');
  });
  app.put('/api/tables/:id', requirePerm('settings'), (req, res) => {
    const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(req.params.id); if (!t) throw new AppError('Not found', 404);
    const n = { ...t, ...req.body };
    if (!n.active && db.prepare(`SELECT 1 FROM orders WHERE table_id = ? AND status IN ('open','billed')`).get(t.id)) throw new AppError('This table has a running order. Settle it first.');
    db.prepare('UPDATE tables SET name = ?, capacity = ?, area_id = ?, sort = ?, active = ? WHERE id = ?')
      .run(text(n.name, 20) || t.name, Math.max(1, num(n.capacity)), num(n.area_id), num(n.sort), n.active ? 1 : 0, t.id);
    notify('board'); res.json({ ok: true });
  });

  /* ---------- staff ---------- */
  app.get('/api/users', requirePerm('staff'), (req, res) => res.json(db.prepare('SELECT id, name, role, active, created_at FROM users ORDER BY active DESC, role, name').all()));
  const checkPin = p => { if (!/^\d{4,6}$/.test(String(p))) throw new AppError('PIN must be 4 to 6 digits'); return String(p); };
  const checkRole = r => { if (!ROLES[r]) throw new AppError('Invalid role'); return r; };
  app.post('/api/users', requirePerm('staff'), (req, res) => {
    const name = text(req.body.name, 40); if (!name) throw new AppError('Name is required');
    const id = db.prepare('INSERT INTO users (name, role, pin_hash) VALUES (?, ?, ?)').run(name, checkRole(req.body.role), hashPin(checkPin(req.body.pin))).lastInsertRowid;
    res.json({ id });
  });
  app.put('/api/users/:id', requirePerm('staff'), (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id); if (!u) throw new AppError('Not found', 404);
    const role = req.body.role ? checkRole(req.body.role) : u.role;
    const active = req.body.active === undefined ? u.active : req.body.active ? 1 : 0;
    if (u.role === 'admin' && (role !== 'admin' || !active)) {
      const admins = db.prepare(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1`).get().n;
      if (admins <= 1) throw new AppError('Keep at least one active owner/admin account');
    }
    db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(text(req.body.name, 40) || u.name, role, active, u.id);
    if (req.body.pin) db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(checkPin(req.body.pin)), u.id);
    if (!active || req.body.pin) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, req.token);
    res.json({ ok: true });
  });

  /* ---------- backups ---------- */
  app.get('/api/backup', requirePerm('settings'), (req, res) => res.json({ dir: backupDir(db), files: listBackups(db) }));
  app.post('/api/backup', requirePerm('settings'), async (req, res, next) => {
    try { await backupNow(db); res.json({ dir: backupDir(db), files: listBackups(db) }); } catch (e) { next(e); }
  });
  app.get('/api/backup/download', requirePerm('settings'), async (req, res, next) => {
    const file = path.join(os.tmpdir(), `almadina-download-${process.pid}-${Date.now()}.db`);
    try {
      await copyDb(db, file);
      res.download(file, `almadina-backup-${localDate(new Date())}.db`, () => fs.rm(file, { force: true }, () => {}));
    } catch (e) { fs.rm(file, { force: true }, () => {}); next(e); }
  });

  /* ---------- web app ---------- */
  const dist = path.resolve('client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}
