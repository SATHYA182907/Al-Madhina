import { useState } from 'react';
import { useData } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { rs, rs2, today, fmtDate, downloadCsv } from '../util.js';
import { motion } from 'motion/react';
import { Skeleton, spring } from '../components/motion.jsx';

const m = k => ({ key: k, money: true });
const REPORTS = {
  daily: { name: 'Daily sales summary', cols: [{ key: 'date', label: 'Date', fmt: v => fmtDate(v, { weekday: 'short', day: 'numeric', month: 'short' }) }, { key: 'bills', label: 'Bills', num: true },
    { ...m('dine_in'), label: 'Dine-in' }, { ...m('parcel'), label: 'Parcel' }, { ...m('cash'), label: 'Cash' }, { ...m('upi'), label: 'UPI' }, { ...m('card'), label: 'Card' },
    { ...m('discount'), label: 'Discount' }, { ...m('tax'), label: 'GST' }, { ...m('net'), label: 'Net sales', bold: true }] },
  items: { name: 'Item-wise sales', cols: [{ key: 'name', label: 'Item' }, { key: 'category', label: 'Category' }, { key: 'qty', label: 'Qty', num: true }, { ...m('parcel_revenue'), label: 'Parcel' }, { ...m('revenue'), label: 'Revenue', bold: true }] },
  categories: { name: 'Category-wise sales', cols: [{ key: 'category', label: 'Category' }, { key: 'qty', label: 'Qty', num: true }, { ...m('parcel_revenue'), label: 'Parcel' }, { ...m('revenue'), label: 'Revenue', bold: true }, { key: 'share', label: 'Share %', num: true, fmt: v => v.toFixed(1) + '%', noTotal: true }] },
  payments: { name: 'Payment modes', cols: [{ key: 'mode', label: 'Mode', fmt: v => v.toUpperCase() }, { key: 'bills', label: 'Bills', num: true }, { ...m('amount'), label: 'Amount', bold: true }] },
  waiters: { name: 'Waiter performance', cols: [{ key: 'waiter', label: 'Waiter' }, { key: 'bills', label: 'Bills', num: true }, { ...m('avg_bill'), label: 'Avg bill', noTotal: true }, { ...m('sales'), label: 'Sales', bold: true }] },
  gst: { name: 'GST report', cols: [{ key: 'date', label: 'Date', fmt: v => fmtDate(v) }, { key: 'bills', label: 'Bills', num: true }, { ...m('taxable'), label: 'Taxable value' }, { ...m('cgst'), label: 'CGST' }, { ...m('sgst'), label: 'SGST' }, { ...m('tax'), label: 'Total GST' }, { ...m('total'), label: 'Invoice value', bold: true }] },
  voids: { name: 'Cancellations & voids', cols: [{ key: 'at', label: 'When' }, { key: 'kind', label: 'Type' }, { key: 'table_name', label: 'Table' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', num: true, noTotal: true }, { ...m('amount'), label: 'Amount' }, { key: 'reason', label: 'Reason' }] },
  expenses: { name: 'Expenses', cols: [{ key: 'date', label: 'Date', fmt: v => fmtDate(v) }, { key: 'category', label: 'Category' }, { key: 'note', label: 'Note' }, { key: 'added_by', label: 'Added by' }, { ...m('amount'), label: 'Amount', bold: true }] },
  dayclose: { name: 'Day close / cash drawer' }
};
const PRESETS = [['Today', 0, 0], ['Yesterday', -1, -1], ['Last 7 days', -6, 0], ['Last 30 days', -29, 0]];

export default function Reports() {
  const [type, setType] = useState('daily');
  const [from, setFrom] = useState(today(-6));
  const [to, setTo] = useState(today());
  const url = `/reports/${type}?from=${from}&to=${to}`;
  const [loaded, , , , loadedUrl] = useData(url);
  const data = loaded && loadedUrl.split('?')[0] === url.split('?')[0] ? loaded : null; // never show one report's data in another's layout
  const R = REPORTS[type];
  const rows = data?.rows || [];
  const fmt = (c, v) => (v == null ? '' : c.fmt ? c.fmt(v) : c.money ? rs(v) : v);
  const total = c => rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0);
  const csv = () => downloadCsv(`almadina-${type}-${from}-to-${to}.csv`, rows, R.cols.map(c => ({ key: c.key, label: c.label, csv: r => (c.money ? rs2(r[c.key]).replace(/,/g, '') : c.fmt ? c.fmt(r[c.key]) : r[c.key]) })));

  return <>
    <Top title="Reports" sub={`${R.name} · ${fmtDate(from)}${from !== to ? ' – ' + fmtDate(to) : ''}`}>
      {R.cols && <button className="btn" onClick={csv} disabled={!rows.length}><Icon name="download" />Excel<span className="hide-s"> / CSV</span></button>}
      <button className="btn hide-m" onClick={() => window.print()}><Icon name="print" />Print</button>
    </Top>
    <div className="content">
      <div className="rp">
        <nav className="card rp-list no-print">{Object.entries(REPORTS).map(([k, r]) => <button key={k} className={type === k ? 'on' : ''} onClick={() => setType(k)}>{type === k && <motion.span layoutId="rp-active" className="pill" transition={spring} />}{r.name}</button>)}</nav>
        <div style={{ minWidth: 0 }}>
          <div className="row wrap no-print rp-range" style={{ marginBottom: 14 }}>
            <label className="row" style={{ gap: 6 }}>From<input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} style={{ width: 150 }} /></label>
            <label className="row" style={{ gap: 6 }}>To<input type="date" value={to} min={from} max={today()} onChange={e => e.target.value && setTo(e.target.value)} style={{ width: 150 }} /></label>
            {PRESETS.map(([l, a, b]) => <button key={l} className={'chip' + (from === today(a) && to === today(b) ? ' on-chip' : '')} onClick={() => { setFrom(today(a)); setTo(today(b)); }}>{l}</button>)}
          </div>
          <h2 className="show-print">Al Madina · {R.name} · {fmtDate(from)} – {fmtDate(to)}</h2>
          {!data ? <Skeleton rows={6} height={40} /> : type === 'dayclose' ? <DayClose d={data} /> : <>
            {data.totals && <div className="rp-sum">
              {[['Item sales (before tax)', data.totals.gross], ['Discounts', data.totals.discount], ['GST', data.totals.tax], ['Net sales (collected)', data.totals.net], ['Bills', data.totals.bills, true], ['Expenses', data.totals.expenses]].map(([l, v, n]) =>
                <div key={l} className="card"><small>{l}</small><b>{n ? v : rs(v)}</b></div>)}
            </div>}
            <div className="card tscroll">
              {!rows.length ? <div className="empty">No data for these dates</div> :
                <table className="t">
                  <thead><tr>{R.cols.map(c => <th key={c.key} className={c.money || c.num ? 'r' : ''}>{c.label}</th>)}</tr></thead>
                  <tbody>{rows.map((r, i) => <tr key={i}>{R.cols.map(c => <td key={c.key} className={c.money || c.num ? 'r' : ''} style={c.bold ? { fontWeight: 700 } : null}>{fmt(c, r[c.key])}</td>)}</tr>)}</tbody>
                  {rows.length > 1 && <tfoot><tr className="tot">{R.cols.map((c, i) => <td key={c.key} className={c.money || c.num ? 'r' : ''}>{i === 0 ? 'Total' : (c.money || c.num) && !c.noTotal ? (c.money ? rs(total(c)) : total(c)) : ''}</td>)}</tr></tfoot>}
                </table>}
            </div>
          </>}
        </div>
      </div>
    </div>
  </>;
}

function DayClose({ d }) {
  const [counted, setCounted] = useState('');
  const [opening, setOpening] = useState('');
  const expected = (Number(opening) || 0) + d.expected_cash;
  const diff = counted === '' ? null : Number(counted) - expected;
  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      <div className="rp-sum">
        <div className="card"><small>Bills</small><b>{d.totals.bills}</b></div>
        <div className="card"><small>Net sales</small><b>{rs(d.totals.net)}</b></div>
        <div className="card"><small>Cash</small><b>{rs(d.cash)}</b></div>
        <div className="card"><small>UPI</small><b>{rs(d.upi)}</b></div>
        <div className="card"><small>Card</small><b>{rs(d.card)}</b></div>
        <div className="card"><small>Expenses paid</small><b>{rs(d.expenses)}</b></div>
      </div>
      <div className="card pad stack">
        <span className="h2">Count the cash drawer</span>
        <div className="grid2">
          <label className="f"><span>Opening cash (float)</span><input type="number" value={opening} onChange={e => setOpening(e.target.value)} placeholder="0" /></label>
          <label className="f"><span>Cash counted now</span><input type="number" value={counted} onChange={e => setCounted(e.target.value)} placeholder="Count notes & coins" /></label>
        </div>
        <div className="row between"><span className="muted">Expected in drawer (opening + cash sales − expenses)</span><b style={{ fontSize: 18 }}>{rs(expected)}</b></div>
        {diff !== null && <div className={'badge ' + (Math.abs(diff) < 1 ? 'b-green' : diff < 0 ? 'b-red' : 'b-amber')} style={{ fontSize: 14, padding: '8px 12px', alignSelf: 'flex-start' }}>
          {Math.abs(diff) < 1 ? '✓ Drawer matches' : diff < 0 ? `Short by ${rs(-diff)}` : `Extra ${rs(diff)}`}</div>}
      </div>
    </div>
  );
}
