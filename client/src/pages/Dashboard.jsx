import { useState } from 'react';
import { useData } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Spinner } from '../components/ui.jsx';
import { AreaChart, Donut, Bars } from '../components/charts.jsx';
import { OrderDetail } from './Orders.jsx';
import { rs, today, clock, billNo, fmtDate } from '../util.js';
import './dashboard.css';

const RANGES = [['today', 'Today', 0, 0], ['yesterday', 'Yesterday', -1, -1], ['7d', '7 days', -6, 0], ['30d', '30 days', -29, 0]];
const MODE_COLORS = { cash: 'var(--c1)', upi: 'var(--c2)', card: 'var(--c3)' };

export default function Dashboard() {
  const [r, setR] = useState('today');
  const [, , a, b] = RANGES.find(x => x[0] === r);
  const [d] = useData(`/dashboard?from=${today(a)}&to=${today(b)}`, ['board']);
  const [open, setOpen] = useState(null);
  const hour = new Date().getHours();

  const delta = (cur, prev, money) => {
    if (!prev) return <span className="muted">—</span>;
    const diff = cur - prev, up = diff >= 0;
    return <span className={up ? 'up' : 'dn'}>{up ? '▲' : '▼'} {money ? rs(Math.abs(diff)) : Math.abs(diff)} vs last week</span>;
  };

  return <>
    <Top title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}`} sub={d ? (d.days > 1 ? `${fmtDate(d.from)} – ${fmtDate(d.to)}` : fmtDate(d.from, { weekday: 'long', day: 'numeric', month: 'long' })) : ''}>
      <div className="tabs">{RANGES.map(([k, l]) => <button key={k} className={r === k ? 'on' : ''} onClick={() => setR(k)}>{l}</button>)}</div>
    </Top>
    <div className="content">
      {!d ? <Spinner /> : <div className="db">
        <div className="db-kpis">
          <div className="card kpi hero"><small>Net sales</small><b>{rs(d.totals.net)}</b><div className="d">{delta(d.totals.net, d.previous.net, true)}</div></div>
          <div className="card kpi"><small>Bills</small><b>{d.totals.bills}</b><div className="d">{delta(d.totals.bills, d.previous.bills)}</div></div>
          <div className="card kpi"><small>Average bill</small><b>{rs(Math.round(d.totals.avg))}</b><div className="d">{delta(Math.round(d.totals.avg), Math.round(d.previous.avg), true)}</div></div>
          <div className="card kpi"><small>Running now</small><b>{rs(d.live.running)}</b><div className="d muted">{d.live.tables} tables open · Expenses {rs(d.totals.expenses)}</div></div>
        </div>
        <div className="db-r2">
          <div className="card pad">
            <div className="row between"><span className="h2">{d.days > 1 ? 'Sales by day' : 'Sales by hour'}</span><span className="muted" style={{ fontSize: 12 }}>₹ net sales</span></div>
            {d.days > 1
              ? <AreaChart data={fillDays(d)} x="label" y="sales" tip={p => <>{p.label}<b>{rs(p.sales)}</b>{p.bills} bills</>} />
              : <AreaChart data={trimHours(d.hourly)} x="label" y="sales" tip={p => <>{p.label}<b>{rs(p.sales)}</b>{p.bills} bills</>} />}
          </div>
          <div className="card pad">
            <span className="h2">Payment modes</span>
            <Donut data={d.payments.map(p => ({ label: p.mode.toUpperCase(), value: p.amount, color: MODE_COLORS[p.mode] }))} center={rs(d.totals.net)} centerLabel="Collected" />
          </div>
        </div>
        <div className="db-r3">
          <div className="card pad">
            <span className="h2">Top selling items</span>
            {!d.topItems.length && <div className="empty">No sales yet</div>}
            {d.topItems.map((t, i) => <div key={t.name} className="ti"><span className={'rk' + (i < 3 ? ' g' : '')}>{i + 1}</span><div className="nm">{t.name}<small>{t.category} · {t.qty} sold</small></div><b>{rs(t.revenue)}</b></div>)}
          </div>
          <div className="card pad">
            <span className="h2">Sales by category</span>
            {!d.categories.length && <div className="empty">No sales yet</div>}
            <Bars data={d.categories.map(c => ({ label: c.category, value: c.revenue, share: c.share }))} />
            {d.orderTypes.length > 0 && <div className="db-types">{d.orderTypes.map(t => <span key={t.type}>{t.type === 'dine' ? 'Dine-in' : 'Parcel'} <b>{rs(t.sales)}</b> · {t.bills} bills</span>)}</div>}
          </div>
          <div className="card pad">
            <span className="h2">Recent bills</span>
            {!d.recent.length && <div className="empty">No bills yet</div>}
            {d.recent.map(o => <button key={o.id} className="rb" onClick={() => setOpen(o.id)}><span className="ic">{o.table_name || '—'}</span>
              <div className="grow"><b>Bill {billNo(o.bill_no)}</b><small>{(o.modes || '').toUpperCase()} · {clock(o.paid_at)}</small></div><b>{rs(o.total)}</b></button>)}
          </div>
        </div>
      </div>}
    </div>
    {open && <OrderDetail id={open} onClose={() => setOpen(null)} />}
  </>;
}

const hl = h => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
function trimHours(hourly) {
  const used = hourly.filter(h => h.sales > 0).map(h => h.hour);
  const from = Math.min(11, ...used), to = Math.max(23, ...used);
  return hourly.slice(from, to + 1).map(h => ({ ...h, label: hl(h.hour) }));
}
function fillDays(d) {
  const out = [], map = Object.fromEntries(d.daily.map(x => [x.date, x]));
  const cur = new Date(d.from + 'T12:00:00'), end = new Date(d.to + 'T12:00:00');
  while (cur <= end) {
    const k = cur.toISOString().slice(0, 10);
    out.push({ label: cur.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), sales: map[k]?.sales || 0, bills: map[k]?.bills || 0 });
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}
