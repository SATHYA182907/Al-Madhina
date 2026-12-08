import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createApp } from '../app.js';
import { computeTotals } from '../orders.js';

test('GST exclusive totals round to the rupee', () => {
  const t = computeTotals([{ price: 400, qty: 1 }, { price: 85, qty: 1 }], { gstRate: 5 });
  assert.deepEqual(t, { subtotal: 485, discount: 0, tax: 24.25, round_off: -0.25, total: 509 });
});

test('GST inclusive totals keep the menu price', () => {
  const t = computeTotals([{ price: 105, qty: 2 }], { gstRate: 5, gstInclusive: true });
  assert.equal(t.total, 210);
  assert.equal(t.tax, 10);
});

test('discounts and voided lines', () => {
  const lines = [{ price: 100, qty: 2 }, { price: 50, qty: 1, void: 1 }];
  assert.equal(computeTotals(lines, { discountType: 'percent', discountValue: 10 }).total, 180);
  assert.equal(computeTotals(lines, { discountType: 'flat', discountValue: 500 }).total, 0);
});

async function server() {
  const db = await freshDb();
  const events = [];
  const srv = createApp(db, e => events.push(e)).listen(0);
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (token, method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const loginAs = async (id, pin) => (await call(null, 'POST', '/api/auth/login', { user_id: id, pin })).body.token;
  return { db, srv, call, loginAs, events };
}

test('full table flow: order, KOT, split bill, settle', async () => {
  const { db, srv, call, loginAs, events } = await server();
  try {
    assert.equal((await call(null, 'POST', '/api/auth/login', { user_id: 2, pin: '0000' })).status, 401);
    const cashier = await loginAs(2, '1111'), waiter = await loginAs(3, '2222'), kitchen = await loginAs(4, '3333');

    const a = (await call(waiter, 'POST', '/api/tables/4/open', { guests: 6 })).body;
    assert.equal(a.sub_label, 'A');
    assert.equal(a.waiter_id, 3);
    await call(waiter, 'POST', `/api/orders/${a.id}/items`, { items: [{ item_id: 1, qty: 1 }, { item_id: 1, qty: 1 }] });
    const o = (await call(waiter, 'GET', `/api/orders/${a.id}`)).body;
    assert.equal(o.items.length, 1, 'same unsent item merges');
    assert.equal(o.items[0].qty, 2);

    const kot = (await call(waiter, 'POST', `/api/orders/${a.id}/kot`, {})).body.kot;
    assert.equal(kot.items.length, 1);
    assert.ok(events.includes('kot:new'));
    assert.equal((await call(waiter, 'PATCH', `/api/lines/${o.items[0].id}`, { qty: 1 })).status, 400, 'sent lines cannot be edited');
    assert.equal((await call(waiter, 'POST', `/api/lines/${o.items[0].id}/void`, { reason: 'x' })).status, 403, 'waiter cannot void');
    assert.equal((await call(waiter, 'POST', `/api/orders/${a.id}/settle`, { payments: [] })).status, 403, 'waiter cannot settle');

    assert.equal((await call(kitchen, 'GET', '/api/kots')).body.length, 1);
    assert.equal((await call(kitchen, 'PATCH', `/api/kots/${kot.id}`, { status: 'ready' })).body.status, 'ready');
    assert.equal((await call(kitchen, 'GET', '/api/tables/board')).status, 403, 'kitchen cannot see billing');

    const b = (await call(cashier, 'POST', '/api/tables/4/open', { split: true })).body;
    assert.equal(b.sub_label, 'B');
    await call(cashier, 'POST', `/api/orders/${b.id}/items`, { items: [{ item_id: 1, qty: 1 }] });

    const board = (await call(cashier, 'GET', '/api/tables/board')).body;
    const t4 = board.flatMap(x => x.tables).find(t => t.id === 4);
    assert.equal(t4.status, 'running');
    assert.equal(t4.orders.length, 2);

    const billed = (await call(cashier, 'POST', `/api/orders/${b.id}/bill`, {})).body;
    assert.equal(billed.order.status, 'billed');
    assert.ok(billed.kot, 'unsent items go to the kitchen when the bill is printed');
    assert.equal(billed.order.bill_no, 1);

    // 2 x 220 = 440 + 5% = 462
    const A = (await call(cashier, 'GET', `/api/orders/${a.id}`)).body;
    assert.equal(A.total, 462);
    assert.equal((await call(cashier, 'POST', `/api/orders/${a.id}/settle`, { payments: [{ mode: 'cash', amount: 462, tendered: 400 }] })).status, 400);
    const paid = (await call(cashier, 'POST', `/api/orders/${a.id}/settle`, { payments: [{ mode: 'cash', amount: 300, tendered: 500 }, { mode: 'upi', amount: 162 }] })).body.order;
    assert.equal(paid.status, 'paid');
    assert.equal(paid.payments[0].change_due, 200);
    assert.equal(paid.bill_no, 2);

    const day = (await call(cashier, 'GET', '/api/reports/dayclose')).body;
    assert.equal(day.cash, 300);
    assert.equal(day.upi, 162);
    assert.equal((await call(cashier, 'GET', '/api/reports/daily')).status, 403, 'cashier cannot see full reports');
  } finally { srv.close(); await db.close(); }
});

test('cancel rules and parcel slots', async () => {
  const { db, srv, call, loginAs } = await server();
  try {
    const cashier = await loginAs(2, '1111'), owner = await loginAs(1, '1234');
    const p = (await call(cashier, 'POST', '/api/parcel', {})).body;
    assert.equal(p.type, 'parcel');
    const p2 = (await call(cashier, 'POST', '/api/parcel', {})).body;
    assert.notEqual(p2.table_id, p.table_id, 'next free parcel slot');
    await call(cashier, 'POST', `/api/orders/${p.id}/items`, { items: [{ item_id: 2, qty: 1 }] });
    await call(cashier, 'POST', `/api/orders/${p.id}/kot`, {});
    assert.equal((await call(cashier, 'POST', `/api/orders/${p.id}/cancel`, {})).status, 403);
    assert.equal((await call(owner, 'POST', `/api/orders/${p.id}/cancel`, {})).status, 400, 'reason needed');
    assert.equal((await call(owner, 'POST', `/api/orders/${p.id}/cancel`, { reason: 'Customer left' })).body.status, 'cancelled');
    assert.equal((await call(cashier, 'POST', `/api/orders/${p2.id}/cancel`, {})).body.status, 'cancelled', 'empty order cancels freely');
  } finally { srv.close(); await db.close(); }
});

test('reports, dashboard, orders list and menu edits run on Postgres', async () => {
  const { db, srv, call, loginAs } = await server();
  try {
    const owner = await loginAs(1, '1234');
    const a = (await call(owner, 'POST', '/api/tables/2/open', {})).body;
    await call(owner, 'POST', `/api/orders/${a.id}/items`, { items: [{ item_id: 3, qty: 2, note: 'less spicy' }, { item_id: 5, qty: 1, is_parcel: true }] });
    await call(owner, 'POST', `/api/orders/${a.id}/discount`, { type: 'percent', value: 10 });
    const s = (await call(owner, 'POST', `/api/orders/${a.id}/settle`, { payments: [{ mode: 'card', amount: (await call(owner, 'GET', `/api/orders/${a.id}`)).body.total }] }));
    assert.equal(s.status, 200, JSON.stringify(s.body));
    for (const r of ['daily', 'items', 'categories', 'payments', 'gst', 'waiters', 'voids', 'expenses', 'dayclose']) {
      const res = await call(owner, 'GET', `/api/reports/${r}`);
      assert.equal(res.status, 200, `${r}: ${JSON.stringify(res.body)}`);
    }
    const daily = (await call(owner, 'GET', '/api/reports/daily')).body;
    assert.equal(daily.rows.length, 1);
    assert.equal(daily.rows[0].card, s.body.order.total);
    const d = (await call(owner, 'GET', '/api/dashboard')).body;
    assert.equal(d.totals.bills, 1);
    assert.equal(typeof d.totals.bills, 'number', 'counts come back as numbers');
    assert.equal(d.recent[0].modes, 'card');
    assert.equal((await call(owner, 'GET', '/api/orders?status=paid')).body.length, 1);
    assert.equal((await call(owner, 'GET', `/api/orders?q=${s.body.order.bill_no}`)).body.length, 1);
    const item = (await call(owner, 'POST', '/api/items', { category_id: 1, name: 'Test Dish', price: 99 })).body;
    assert.equal(item.price, 99);
    assert.equal((await call(owner, 'PATCH', `/api/items/${item.id}/available`, { available: false })).body.available, 0);
    assert.equal((await call(owner, 'GET', '/api/orders/abc')).status, 404);
    const st = (await call(owner, 'PUT', '/api/settings', { gst_rate: '50' }));
    assert.equal(st.status, 400);
    assert.equal((await call(owner, 'GET', '/api/settings')).body.gst_rate, '5', 'bad settings are not saved');
  } finally { srv.close(); await db.close(); }
});

test('wrong PINs lock the user out, a correct PIN after the wait works', async () => {
  const { db, srv, call } = await server();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await call(null, 'POST', '/api/auth/login', { user_id: 2, pin: '0000' })).status, 401);
    assert.equal((await call(null, 'POST', '/api/auth/login', { user_id: 2, pin: '1111' })).status, 429, 'locked even with the right PIN');
    await db.run('UPDATE login_failures SET at = at - 61000');
    assert.equal((await call(null, 'POST', '/api/auth/login', { user_id: 2, pin: '1111' })).status, 200);
  } finally { srv.close(); await db.close(); }
});

test('two bills at the same moment get different bill numbers', async () => {
  const { db, srv, call, loginAs } = await server();
  try {
    const c = await loginAs(2, '1111');
    const ids = [];
    for (const t of [1, 2, 3, 5]) {
      const o = (await call(c, 'POST', `/api/tables/${t}/open`, {})).body;
      await call(c, 'POST', `/api/orders/${o.id}/items`, { items: [{ item_id: 1, qty: 1 }] });
      ids.push(o.id);
    }
    const res = await Promise.all(ids.map(id => call(c, 'POST', `/api/orders/${id}/bill`, {})));
    const nos = res.map(r => r.body.order.bill_no).sort();
    assert.deepEqual(nos, [1, 2, 3, 4]);
  } finally { srv.close(); await db.close(); }
});
