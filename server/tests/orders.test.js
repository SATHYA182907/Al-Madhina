import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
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
  const db = openDb(':memory:');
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
  const { srv, call, loginAs, events } = await server();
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
  } finally { srv.close(); }
});

test('cancel rules and parcel slots', async () => {
  const { srv, call, loginAs } = await server();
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
  } finally { srv.close(); }
});
