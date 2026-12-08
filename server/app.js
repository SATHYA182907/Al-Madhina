import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { authMiddleware, requirePerm, login, can, hashPin, ROLES } from './auth.js';
import { getSettings, DEFAULT_SETTINGS } from './db.js';
import * as O from './orders.js';
import { dashboard, report } from './reports.js';
import { backupNow, exportAll, listBackups, pack } from './backup.js';
import { clientRealtimeConfig } from './realtime.js';
import { todayLocal } from './time.js';

const { AppError } = O;

/**
 * Builds the HTTP API. `notify(event, payload)` pushes live updates to connected screens.
 * Options: serveClient (serve client/dist; default true), cronSecret (protects /api/cron/backup).
 */
export function createApp(db, notify = () => {}, { serveClient = true, cronSecret = process.env.CRON_SECRET } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use('/api', (req, res, next) => { res.set('cache-control', 'no-store'); next(); });

  const changed = (orderId) => { notify('board'); notify('kots'); if (orderId) notify('order', { id: orderId }); };
  const num = v => { const n = Number(v); if (!Number.isFinite(n)) throw new AppError('Invalid number'); return n; };
  const id = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new AppError('Not found', 404); return n; };
  const text = (v, max = 120) => { const s = String(v ?? '').trim(); if (s.length > max) throw new AppError('Text is too long'); return s; };
  const withRealtime = async body => ({ ...body, realtime: await clientRealtimeConfig(db) });

  /* ---------- public ---------- */
  app.get('/api/auth/staff', async (req, res) => {
    const s = await getSettings(db);
    res.json({
      restaurant: { name: s.restaurant_name, tagline: s.tagline },
      staff: await db.all(`SELECT id, name, role FROM users WHERE active = 1 ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'manager' THEN 1 WHEN 'cashier' THEN 2 WHEN 'waiter' THEN 3 ELSE 4 END, name`)
    });
  });
  app.post('/api/auth/login', async (req, res) => {
    const r = await login(db, Number(req.body.user_id), String(req.body.pin || '').slice(0, 12));
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(await withRealtime({ ...r, permissions: ROLES[r.user.role] }));
  });

  // Daily backup, called by Vercel Cron (which sends "Authorization: Bearer <CRON_SECRET>").
  app.get('/api/cron/backup', async (req, res) => {
    if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ error: 'Not allowed' });
    res.json({ saved: await backupNow(db) });
  });

  /* ---------- everything below needs a login ---------- */
  app.use('/api', authMiddleware(db));
  app.get('/api/auth/me', async (req, res) => res.json(await withRealtime({ user: req.user, permissions: ROLES[req.user.role] })));
  app.post('/api/auth/logout', async (req, res) => { await db.run('DELETE FROM sessions WHERE token = ?', [req.token]); res.json({ ok: true }); });

  app.get('/api/settings', async (req, res) => res.json(await getSettings(db)));
  app.put('/api/settings', requirePerm('settings'), async (req, res) => {
    const next = { ...await getSettings(db) };
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in req.body) next[k] = text(req.body[k], 300);
    const rate = Number(next.gst_rate);
    if (!(rate >= 0 && rate <= 28)) throw new AppError('GST rate must be between 0 and 28');
    await db.tx(async t => {
      for (const k of Object.keys(DEFAULT_SETTINGS))
        await t.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [k, next[k]]);
    });
    res.json(await getSettings(db));
  });

  /* ---------- menu ---------- */
  app.get('/api/menu', async (req, res) => {
    const all = req.query.all === '1';
    const [categories, items] = await Promise.all([
      db.all(`SELECT * FROM categories ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`),
      db.all(`SELECT * FROM items ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`)
    ]);
    res.json({ categories, items });
  });
  app.post('/api/categories', requirePerm('menu'), async (req, res) => {
    const name = text(req.body.name); if (!name) throw new AppError('Name is required');
    const sort = (await db.get('SELECT COALESCE(MAX(sort),0)+1 s FROM categories')).s;
    const row = await db.get('INSERT INTO categories (name, station, sort) VALUES (?, ?, ?) RETURNING *', [name, text(req.body.station) || 'kitchen', sort]);
    notify('menu'); res.json(row);
  });
  app.put('/api/categories/:id', requirePerm('menu'), async (req, res) => {
    const c = await db.get('SELECT * FROM categories WHERE id = ?', [id(req.params.id)]); if (!c) throw new AppError('Not found', 404);
    const n = { ...c, ...req.body };
    const row = await db.get('UPDATE categories SET name = ?, station = ?, sort = ?, active = ? WHERE id = ? RETURNING *',
      [text(n.name) || c.name, text(n.station) || 'kitchen', num(n.sort), n.active ? 1 : 0, c.id]);
    notify('menu'); res.json(row);
  });
  const itemFields = async (b, old = {}) => {
    const n = { ...old, ...b };
    const r = { category_id: id(n.category_id), name: text(n.name), code: text(n.code, 20) || null, price: num(n.price), is_veg: n.is_veg ? 1 : 0,
      description: text(n.description, 200) || null, sort: num(n.sort ?? 0), active: n.active === undefined ? 1 : n.active ? 1 : 0, available: n.available === undefined ? 1 : n.available ? 1 : 0 };
    if (!r.name) throw new AppError('Name is required');
    if (!(r.price >= 0 && r.price < 1e7)) throw new AppError('Price must be 0 or more');
    if (!await db.get('SELECT 1 FROM categories WHERE id = ?', [r.category_id])) throw new AppError('Choose a category');
    return r;
  };
  app.post('/api/items', requirePerm('menu'), async (req, res) => {
    const f = await itemFields(req.body);
    const row = await db.get(`INSERT INTO items (category_id, name, code, price, is_veg, description, sort, active, available)
      VALUES (@category_id, @name, @code, @price, @is_veg, @description, @sort, @active, @available) RETURNING *`, f);
    notify('menu'); res.json(row);
  });
  app.put('/api/items/:id', requirePerm('menu'), async (req, res) => {
    const old = await db.get('SELECT * FROM items WHERE id = ?', [id(req.params.id)]); if (!old) throw new AppError('Not found', 404);
    const f = await itemFields(req.body, old);
    const row = await db.get(`UPDATE items SET category_id=@category_id, name=@name, code=@code, price=@price, is_veg=@is_veg, description=@description,
      sort=@sort, active=@active, available=@available WHERE id=@id RETURNING *`, { ...f, id: old.id });
    notify('menu'); res.json(row);
  });
  // Cashiers can mark a dish out of stock during service.
  app.patch('/api/items/:id/available', requirePerm('settle'), async (req, res) => {
    const row = await db.get('UPDATE items SET available = ? WHERE id = ? RETURNING *', [req.body.available ? 1 : 0, id(req.params.id)]);
    if (!row) throw new AppError('Not found', 404);
    notify('menu'); res.json(row);
  });

  /* ---------- tables & orders ---------- */
  app.get('/api/tables/board', requirePerm('tables'), async (req, res) => res.json(await O.tableBoard(db)));
  app.get('/api/tables/:id/orders', requirePerm('order'), async (req, res) => {
    const t = await db.get('SELECT t.*, a.name area, a.kind FROM tables t JOIN areas a ON a.id = t.area_id WHERE t.id = ?', [id(req.params.id)]);
    if (!t) throw new AppError('Table not found', 404);
    res.json({ table: t, orders: await O.tableOrders(db, t.id) });
  });
  app.post('/api/tables/:id/open', requirePerm('order'), async (req, res) => {
    const o = await O.openOrder(db, { table_id: id(req.params.id), guests: req.body.guests ? num(req.body.guests) : null, split: !!req.body.split,
      waiter_id: req.user.role === 'waiter' ? req.user.id : (req.body.waiter_id ? id(req.body.waiter_id) : null), created_by: req.user.id });
    changed(o.id); res.json(o);
  });
  app.post('/api/parcel', requirePerm('order'), async (req, res) => { const o = await O.openParcel(db, req.user.id); changed(o.id); res.json(o); });

  app.get('/api/orders', requirePerm('orders'), async (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : null;
    const status = ['open', 'billed', 'paid', 'cancelled'].includes(req.query.status) ? req.query.status : null;
    const q = req.query.q ? String(req.query.q).trim().slice(0, 40) : null;
    const rows = await db.all(`SELECT o.*, t.name table_name, u.name waiter,
        (SELECT string_agg(DISTINCT mode, ',') FROM payments WHERE order_id = o.id) modes,
        (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id = o.id AND void = 0) item_count
      FROM orders o LEFT JOIN tables t ON t.id = o.table_id LEFT JOIN users u ON u.id = o.waiter_id
      WHERE (@date::text IS NULL OR substr(COALESCE(o.paid_at, o.created_at),1,10) = @date::text) AND (@status::text IS NULL OR o.status = @status::text)
        AND (@q::text IS NULL OR CAST(o.bill_no AS TEXT) = @q::text OR o.customer_phone LIKE '%' || @q::text || '%' OR t.name = @q::text)
      ORDER BY o.id DESC LIMIT 300`, { date, status, q });
    res.json(rows);
  });
  app.get('/api/orders/:id', requirePerm('order'), async (req, res) => res.json(await O.getOrder(db, id(req.params.id))));
  app.post('/api/orders/:id/items', requirePerm('order'), async (req, res) => { const o = await O.addItems(db, id(req.params.id), req.body.items); changed(o.id); res.json(o); });
  app.patch('/api/lines/:id', requirePerm('order'), async (req, res) => { const o = await O.updateLine(db, id(req.params.id), req.body); changed(o.id); res.json(o); });
  app.post('/api/lines/:id/void', requirePerm('void'), async (req, res) => { const o = await O.voidLine(db, id(req.params.id), text(req.body.reason, 200)); changed(o.id); res.json(o); });
  app.post('/api/orders/:id/kot', requirePerm('order'), async (req, res) => {
    const r = await O.sendKot(db, id(req.params.id), req.user.id, text(req.body.note, 200)); changed(r.order.id); notify('kot:new', r.kot); res.json(r);
  });
  app.patch('/api/orders/:id', requirePerm('order'), async (req, res) => {
    const b = req.body, patch = {};
    if ('guests' in b) patch.guests = b.guests ? num(b.guests) : null;
    if ('customer_name' in b) patch.customer_name = text(b.customer_name, 80);
    if ('customer_phone' in b) { patch.customer_phone = text(b.customer_phone, 15); if (patch.customer_phone && !/^[+\d\s-]{6,15}$/.test(patch.customer_phone)) throw new AppError('Invalid phone number'); }
    if ('note' in b) patch.note = text(b.note, 200);
    if ('waiter_id' in b) patch.waiter_id = b.waiter_id ? id(b.waiter_id) : null;
    const o = await O.updateOrderInfo(db, id(req.params.id), patch); changed(o.id); res.json(o);
  });
  app.post('/api/orders/:id/discount', requirePerm('settle'), async (req, res) => { const o = await O.setDiscount(db, id(req.params.id), req.body); changed(o.id); res.json(o); });
  app.post('/api/orders/:id/bill', requirePerm('settle'), async (req, res) => {
    const r = await O.billOrder(db, id(req.params.id), req.user.id); changed(r.order.id); if (r.kot) notify('kot:new', r.kot); res.json(r);
  });
  app.post('/api/orders/:id/settle', requirePerm('settle'), async (req, res) => {
    const r = await O.settleOrder(db, id(req.params.id), req.body.payments, req.user.id); changed(r.order.id); if (r.kot) notify('kot:new', r.kot); res.json(r);
  });
  app.post('/api/orders/:id/cancel', requirePerm('order'), async (req, res) => {
    const o = await O.cancelOrder(db, id(req.params.id), text(req.body.reason, 200), can(req.user, 'void')); changed(o.id); res.json(o);
  });
  app.post('/api/orders/:id/move', requirePerm('order'), async (req, res) => { const o = await O.moveOrder(db, id(req.params.id), id(req.body.table_id)); changed(o.id); res.json(o); });

  /* ---------- kitchen ---------- */
  const kitchenOrWaiter = (req, res, next) => (can(req.user, 'kitchen') || can(req.user, 'order') ? next() : res.status(403).json({ error: 'Not allowed for your role' }));
  app.get('/api/kots', kitchenOrWaiter, async (req, res) => res.json(await O.activeKots(db)));
  app.get('/api/kots/:id', kitchenOrWaiter, async (req, res) => res.json(await O.getKot(db, id(req.params.id))));
  app.patch('/api/kots/:id', kitchenOrWaiter, async (req, res) => {
    const k = await O.setKotStatus(db, id(req.params.id), req.body.status);
    notify('kots'); notify('order', { id: k.order_id }); if (k.status === 'ready') notify('kot:ready', k);
    res.json(k);
  });

  /* ---------- reports ---------- */
  app.get('/api/dashboard', requirePerm('dashboard'), async (req, res) => res.json(await dashboard(db, req.query)));
  app.get('/api/reports/:type', (req, res, next) => {
    // Cashiers may see the day-close report only.
    if (req.params.type === 'dayclose' ? can(req.user, 'settle') : can(req.user, 'reports')) return next();
    res.status(403).json({ error: 'Not allowed for your role' });
  }, async (req, res) => res.json(await report(db, req.params.type, req.query)));

  /* ---------- expenses ---------- */
  app.get('/api/expenses', requirePerm('expenses'), async (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : null;
    res.json(await db.all(`SELECT e.*, u.name added_by FROM expenses e LEFT JOIN users u ON u.id = e.user_id
      WHERE (@date::text IS NULL OR e.date = @date::text) ORDER BY e.date DESC, e.id DESC LIMIT 300`, { date }));
  });
  app.post('/api/expenses', requirePerm('expenses'), async (req, res) => {
    const amount = num(req.body.amount), category = text(req.body.category, 60), date = text(req.body.date, 10);
    if (!(amount > 0 && amount < 1e8)) throw new AppError('Amount must be more than 0');
    if (!category) throw new AppError('Choose a category');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('Invalid date');
    res.json(await db.get('INSERT INTO expenses (date, category, amount, note, user_id) VALUES (?, ?, ?, ?, ?) RETURNING *', [date, category, amount, text(req.body.note, 200) || null, req.user.id]));
  });
  app.delete('/api/expenses/:id', requirePerm('expenses'), async (req, res) => {
    if (!can(req.user, 'void')) throw new AppError('Only a manager can delete expenses', 403);
    await db.run('DELETE FROM expenses WHERE id = ?', [id(req.params.id)]); res.json({ ok: true });
  });

  /* ---------- floor setup (areas & tables) ---------- */
  app.get('/api/areas', requirePerm('settings'), async (req, res) => res.json({
    areas: await db.all('SELECT * FROM areas ORDER BY sort, id'), tables: await db.all('SELECT * FROM tables ORDER BY sort, id')
  }));
  app.post('/api/areas', requirePerm('settings'), async (req, res) => {
    const name = text(req.body.name, 40); if (!name) throw new AppError('Name is required');
    const kind = req.body.kind === 'parcel' ? 'parcel' : 'dine';
    const sort = (await db.get('SELECT COALESCE(MAX(sort),0)+1 s FROM areas')).s;
    res.json(await db.get('INSERT INTO areas (name, kind, sort) VALUES (?, ?, ?) RETURNING id', [name, kind, sort])); notify('board');
  });
  app.put('/api/areas/:id', requirePerm('settings'), async (req, res) => {
    const a = await db.get('SELECT * FROM areas WHERE id = ?', [id(req.params.id)]); if (!a) throw new AppError('Not found', 404);
    const n = { ...a, ...req.body };
    await db.run('UPDATE areas SET name = ?, kind = ?, sort = ?, active = ? WHERE id = ?', [text(n.name, 40) || a.name, n.kind === 'parcel' ? 'parcel' : 'dine', num(n.sort), n.active ? 1 : 0, a.id]);
    notify('board'); res.json({ ok: true });
  });
  app.post('/api/tables', requirePerm('settings'), async (req, res) => {
    const name = text(req.body.name, 20); if (!name) throw new AppError('Name is required');
    const area = await db.get('SELECT id FROM areas WHERE id = ?', [id(req.body.area_id)]); if (!area) throw new AppError('Choose an area');
    const sort = (await db.get('SELECT COALESCE(MAX(sort),0)+1 s FROM tables WHERE area_id = ?', [area.id])).s;
    res.json(await db.get('INSERT INTO tables (area_id, name, capacity, sort) VALUES (?, ?, ?, ?) RETURNING id', [area.id, name, Math.max(1, num(req.body.capacity || 4)), sort]));
    notify('board');
  });
  app.put('/api/tables/:id', requirePerm('settings'), async (req, res) => {
    const t = await db.get('SELECT * FROM tables WHERE id = ?', [id(req.params.id)]); if (!t) throw new AppError('Not found', 404);
    const n = { ...t, ...req.body };
    if (!n.active && await db.get(`SELECT 1 FROM orders WHERE table_id = ? AND status IN ('open','billed')`, [t.id])) throw new AppError('This table has a running order. Settle it first.');
    await db.run('UPDATE tables SET name = ?, capacity = ?, area_id = ?, sort = ?, active = ? WHERE id = ?',
      [text(n.name, 20) || t.name, Math.max(1, num(n.capacity)), id(n.area_id), num(n.sort), n.active ? 1 : 0, t.id]);
    notify('board'); res.json({ ok: true });
  });

  /* ---------- staff ---------- */
  app.get('/api/users', requirePerm('staff'), async (req, res) => res.json(await db.all('SELECT id, name, role, active, created_at FROM users ORDER BY active DESC, role, name')));
  const checkPin = p => { if (!/^\d{4,6}$/.test(String(p))) throw new AppError('PIN must be 4 to 6 digits'); return String(p); };
  const checkRole = r => { if (!ROLES[r]) throw new AppError('Invalid role'); return r; };
  app.post('/api/users', requirePerm('staff'), async (req, res) => {
    const name = text(req.body.name, 40); if (!name) throw new AppError('Name is required');
    res.json(await db.get('INSERT INTO users (name, role, pin_hash) VALUES (?, ?, ?) RETURNING id', [name, checkRole(req.body.role), hashPin(checkPin(req.body.pin))]));
  });
  app.put('/api/users/:id', requirePerm('staff'), async (req, res) => {
    const u = await db.get('SELECT * FROM users WHERE id = ?', [id(req.params.id)]); if (!u) throw new AppError('Not found', 404);
    const role = req.body.role ? checkRole(req.body.role) : u.role;
    const active = req.body.active === undefined ? u.active : req.body.active ? 1 : 0;
    const pin = req.body.pin ? checkPin(req.body.pin) : null;
    await db.tx(async t => {
      if (u.role === 'admin' && (role !== 'admin' || !active)) {
        const admins = (await t.get(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1`)).n;
        if (admins <= 1) throw new AppError('Keep at least one active owner/admin account');
      }
      await t.run('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?', [text(req.body.name, 40) || u.name, role, active, u.id]);
      if (pin) {
        await t.run('UPDATE users SET pin_hash = ? WHERE id = ?', [hashPin(pin), u.id]);
        await t.run('DELETE FROM login_failures WHERE user_id = ?', [u.id]);
      }
      if (!active || pin) await t.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', [u.id, req.token]);
    });
    res.json({ ok: true });
  });

  /* ---------- backups ---------- */
  app.get('/api/backup', requirePerm('settings'), async (req, res) => {
    try { res.json(await listBackups()); } catch (e) { res.json({ where: null, files: [], error: e.message }); }
  });
  app.post('/api/backup', requirePerm('settings'), async (req, res) => {
    try { await backupNow(db); } catch (e) { throw new AppError(`Backup failed: ${e.message}`, 500); }
    res.json(await listBackups());
  });
  app.get('/api/backup/download', requirePerm('settings'), async (req, res) => {
    res.set('content-type', 'application/gzip');
    res.set('content-disposition', `attachment; filename="almadina-backup-${todayLocal()}.json.gz"`);
    res.send(pack(await exportAll(db)));
  });

  /* ---------- web app ---------- */
  const dist = path.resolve('client/dist');
  if (serveClient && fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
    console.error(err);
    const dbDown = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|DATABASE_URL|password authentication|Tenant or user not found/i.test(String(err.message) + (err.code || ''));
    res.status(dbDown ? 503 : 500).json({ error: dbDown ? 'Cannot reach the database. Check the internet connection, or the database settings.' : 'Something went wrong. Please try again.' });
  });
  return app;
}
