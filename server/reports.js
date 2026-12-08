import { AppError } from './orders.js';
import { todayLocal } from './time.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const r2 = n => Math.round(((n || 0) + Number.EPSILON) * 100) / 100;

export function range(q) {
  const today = todayLocal();
  const from = q.from || today, to = q.to || from;
  if (!DATE.test(from) || !DATE.test(to)) throw new AppError('Dates must be YYYY-MM-DD');
  if (from > to) throw new AppError('"From" date is after "To" date');
  return { from, to };
}

/** Calendar date of a Date object, as YYYY-MM-DD (used for date arithmetic only). */
export function localDate(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const PAID = `o.status = 'paid' AND substr(o.paid_at,1,10) BETWEEN @from AND @to`;

async function totals(db, from, to) {
  const t = await db.get(`SELECT COUNT(*) bills, COALESCE(SUM(total),0) net, COALESCE(SUM(discount),0) discount, COALESCE(SUM(tax),0) tax,
    COALESCE(SUM(subtotal),0) gross FROM orders o WHERE ${PAID}`, { from, to });
  t.avg = t.bills ? r2(t.net / t.bills) : 0;
  t.expenses = (await db.get('SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE date BETWEEN ? AND ?', [from, to])).v;
  return t;
}

function shift(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return localDate(d);
}

export async function dashboard(db, q) {
  const { from, to } = range(q);
  const days = Math.round((new Date(to + 'T12:00:00') - new Date(from + 'T12:00:00')) / 864e5) + 1;
  const back = -7 * Math.ceil(days / 7);
  const p = { from, to };
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, sales: 0, bills: 0 }));
  const [current, previous, hours, daily, payments, items, categories, orderTypes, recent, live] = await Promise.all([
    totals(db, from, to),
    totals(db, shift(from, back), shift(to, back)),
    db.all(`SELECT CAST(substr(paid_at,12,2) AS INTEGER) h, SUM(total) s, COUNT(*) n FROM orders o WHERE ${PAID} GROUP BY 1`, p),
    days > 1 ? db.all(`SELECT substr(paid_at,1,10) date, SUM(total) sales, COUNT(*) bills FROM orders o WHERE ${PAID} GROUP BY 1 ORDER BY 1`, p) : [],
    db.all(`SELECT p.mode, SUM(p.amount) amount, COUNT(*) n FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${PAID} GROUP BY p.mode`, p),
    itemSales(db, p),
    categorySales(db, p),
    db.all(`SELECT type, SUM(total) sales, COUNT(*) bills FROM orders o WHERE ${PAID} GROUP BY type`, p),
    db.all(`SELECT o.id, o.bill_no, o.total, o.paid_at, o.sub_label, t.name table_name,
        (SELECT string_agg(DISTINCT mode, ',') FROM payments WHERE order_id = o.id) modes
      FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.status = 'paid' ORDER BY o.paid_at DESC, o.id DESC LIMIT 6`),
    db.get(`SELECT COUNT(DISTINCT table_id) tables, COALESCE(SUM(total),0) running FROM orders WHERE status IN ('open','billed')`)
  ]);
  for (const r of hours) { hourly[r.h].sales = r2(r.s); hourly[r.h].bills = r.n; }
  return { from, to, days, totals: current, previous, hourly, daily, payments, topItems: items.slice(0, 6), categories, orderTypes, recent, live };
}

function itemSales(db, p) {
  return db.all(`SELECT oi.name, c.name category, SUM(oi.qty) qty, SUM(oi.qty * oi.price) revenue,
      SUM(CASE WHEN oi.is_parcel = 1 OR o.type = 'parcel' THEN oi.qty * oi.price ELSE 0 END) parcel_revenue
    FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN categories c ON c.id = oi.category_id
    WHERE oi.void = 0 AND ${PAID} GROUP BY oi.item_id, oi.name, c.name ORDER BY revenue DESC`, p);
}

async function categorySales(db, p) {
  const rows = await db.all(`SELECT COALESCE(c.name,'Other') category, SUM(oi.qty) qty, SUM(oi.qty * oi.price) revenue,
      SUM(CASE WHEN oi.is_parcel = 1 OR o.type = 'parcel' THEN oi.qty * oi.price ELSE 0 END) parcel_revenue
    FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN categories c ON c.id = oi.category_id
    WHERE oi.void = 0 AND ${PAID} GROUP BY 1 ORDER BY revenue DESC`, p);
  const all = rows.reduce((s, r) => s + r.revenue, 0) || 1;
  return rows.map(r => ({ ...r, share: r2(r.revenue / all * 100) }));
}

export async function report(db, type, q) {
  const { from, to } = range(q);
  const p = { from, to };
  switch (type) {
    case 'daily': {
      const rows = await db.all(`SELECT substr(o.paid_at,1,10) date, COUNT(*) bills,
          SUM(CASE WHEN o.type='dine' THEN o.total ELSE 0 END) dine_in, SUM(CASE WHEN o.type='parcel' THEN o.total ELSE 0 END) parcel,
          SUM(o.discount) discount, SUM(o.tax) tax, SUM(o.total) net,
          COALESCE(SUM(pm.cash),0) cash, COALESCE(SUM(pm.upi),0) upi, COALESCE(SUM(pm.card),0) card
        FROM orders o LEFT JOIN (SELECT order_id, SUM(CASE WHEN mode='cash' THEN amount ELSE 0 END) cash,
            SUM(CASE WHEN mode='upi' THEN amount ELSE 0 END) upi, SUM(CASE WHEN mode='card' THEN amount ELSE 0 END) card
          FROM payments GROUP BY order_id) pm ON pm.order_id = o.id
        WHERE ${PAID} GROUP BY 1 ORDER BY 1`, p);
      return { from, to, totals: await totals(db, from, to), rows };
    }
    case 'items': return { from, to, rows: await itemSales(db, p) };
    case 'categories': return { from, to, rows: await categorySales(db, p) };
    case 'payments': return {
      from, to, rows: await db.all(`SELECT p.mode, COUNT(DISTINCT p.order_id) bills, SUM(p.amount) amount FROM payments p JOIN orders o ON o.id = p.order_id
        WHERE ${PAID} GROUP BY p.mode ORDER BY amount DESC`, p)
    };
    case 'gst': return {
      from, to, rows: await db.all(`SELECT substr(o.paid_at,1,10) date, COUNT(*) bills, SUM(o.total - o.tax - o.round_off) taxable,
        SUM(o.tax) / 2.0 cgst, SUM(o.tax) / 2.0 sgst, SUM(o.tax) tax, SUM(o.total) total
        FROM orders o WHERE ${PAID} GROUP BY 1 ORDER BY 1`, p)
    };
    case 'waiters': return {
      from, to, rows: await db.all(`SELECT COALESCE(u.name,'(none)') waiter, COUNT(*) bills, SUM(o.total) sales, AVG(o.total) avg_bill
        FROM orders o LEFT JOIN users u ON u.id = o.waiter_id WHERE ${PAID} GROUP BY o.waiter_id, u.name ORDER BY sales DESC`, p)
    };
    case 'voids': {
      const [orders, lines] = await Promise.all([
        db.all(`SELECT 'Cancelled order' kind, substr(o.created_at,1,16) at, COALESCE(t.name,'') table_name, '' item, 0 qty, o.total amount, COALESCE(o.cancel_reason,'') reason
          FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.status = 'cancelled' AND substr(o.created_at,1,10) BETWEEN @from AND @to`, p),
        db.all(`SELECT 'Voided item' kind, substr(oi.created_at,1,16) at, COALESCE(t.name,'') table_name, oi.name item, oi.qty, oi.qty*oi.price amount, COALESCE(oi.void_reason,'') reason
          FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN tables t ON t.id = o.table_id WHERE oi.void = 1 AND substr(oi.created_at,1,10) BETWEEN @from AND @to`, p)
      ]);
      return { from, to, rows: [...orders, ...lines].sort((a, b) => a.at.localeCompare(b.at)) };
    }
    case 'expenses': return {
      from, to, rows: await db.all(`SELECT e.date, e.category, e.amount, e.note, u.name added_by FROM expenses e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.date BETWEEN ? AND ? ORDER BY e.date, e.id`, [from, to])
    };
    case 'dayclose': {
      const t = await totals(db, from, to);
      const pay = Object.fromEntries((await db.all(`SELECT p.mode, SUM(p.amount) amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${PAID} GROUP BY p.mode`, p)).map(r => [r.mode, r.amount]));
      const cashExpenses = t.expenses;
      return { from, to, totals: t, cash: pay.cash || 0, upi: pay.upi || 0, card: pay.card || 0, expenses: cashExpenses, expected_cash: r2((pay.cash || 0) - cashExpenses) };
    }
    default: throw new AppError('Unknown report', 404);
  }
}
