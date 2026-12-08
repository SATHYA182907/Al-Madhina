import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api.js';
import { useData, useSettings } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { Modal, Spinner, useAction } from '../components/ui.jsx';
import { printBill } from '../components/print.js';
import { billNo, clock, rs, today, tableLabel, fmtDate } from '../util.js';
import { motion } from 'motion/react';
import { Seg, Skeleton } from '../components/motion.jsx';

const ST = { open: ['Running', 'b-amber'], billed: ['Bill printed', 'b-blue'], paid: ['Paid', 'b-green'], cancelled: ['Cancelled', 'b-red'] };

export default function Orders() {
  const [date, setDate] = useState(today());
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [rows] = useData(`/orders?date=${date}${status ? `&status=${status}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`, ['board']);
  const [open, setOpen] = useState(null);
  const paid = (rows || []).filter(r => r.status === 'paid');

  return <>
    <Top title="Orders" sub={`${fmtDate(date)} · ${paid.length} paid bills · ${rs(paid.reduce((s, r) => s + r.total, 0))}`}>
      <input className="top-date" type="date" value={date} max={today()} onChange={e => e.target.value && setDate(e.target.value)} style={{ width: 160 }} />
    </Top>
    <div className="content">
      <div className="row wrap" style={{ marginBottom: 14 }}>
        <Seg id="ostatus" value={status} onChange={setStatus} options={[['', 'All'], ['paid', 'Paid'], ['open', 'Running'], ['billed', 'Bill printed'], ['cancelled', 'Cancelled']]} />
        <div className="search m-full" style={{ width: 280 }}><Icon name="search" /><input placeholder="Bill no, table or phone" value={q} onChange={e => setQ(e.target.value)} /></div>
      </div>
      <div className="card tscroll">
        {!rows ? <Skeleton rows={6} height={40} /> : !rows.length ? <div className="empty">No orders for this day</div> :
          <><table className="t hide-s">
            <thead><tr><th>Bill</th><th>Table</th><th>Status</th><th>Time</th><th className="hide-s">Waiter</th><th className="r hide-s">Items</th><th className="hide-s">Paid by</th><th className="r">Total</th></tr></thead>
            <tbody>{rows.map((o, i) => (
              <motion.tr key={o.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 20) * .02 }} onClick={() => setOpen(o.id)} style={{ cursor: 'pointer' }}>
                <td><b>{billNo(o.bill_no)}</b></td><td>{tableLabel(o)}</td>
                <td><span className={'badge ' + ST[o.status][1]}>{ST[o.status][0]}</span></td>
                <td>{clock(o.paid_at || o.created_at)}</td><td className="hide-s">{o.waiter || '—'}</td><td className="r hide-s">{o.item_count}</td>
                <td className="hide-s" style={{ textTransform: 'uppercase', fontSize: 12 }}>{o.modes || '—'}</td><td className="r"><b>{rs(o.total)}</b></td>
              </motion.tr>))}</tbody>
          </table>
          <div className="mlist show-s">{rows.map((o, i) => (
            <motion.button key={o.id} className="mrow" onClick={() => setOpen(o.id)} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 15) * .02 }}>
              <span className="mrow-ic">{tableLabel(o)}</span>
              <span className="mrow-main"><b>{o.bill_no ? `Bill ${billNo(o.bill_no)}` : 'Not billed yet'}</b>
                <small>{clock(o.paid_at || o.created_at)} · {o.item_count} {o.item_count === 1 ? 'item' : 'items'}{o.modes ? ' · ' + o.modes.toUpperCase().replace(/,/g, ' + ') : ''}{o.waiter ? ' · ' + o.waiter : ''}</small></span>
              <span className="mrow-end"><b>{rs(o.total)}</b><span className={'badge ' + ST[o.status][1]}>{ST[o.status][0]}</span></span>
            </motion.button>))}</div></>}
      </div>
    </div>
    {open && <OrderDetail id={open} onClose={() => setOpen(null)} />}
  </>;
}

export function OrderDetail({ id, onClose }) {
  const [o] = useData(`/orders/${id}`);
  const settings = useSettings();
  const nav = useNavigate();
  const [run] = useAction();
  return (
    <Modal title={o ? `Bill ${billNo(o.bill_no)} · ${tableLabel(o)}` : 'Bill'} onClose={onClose} width={520}>
      {!o ? <Spinner /> : <>
        <div className="row wrap muted" style={{ fontSize: 12.5, gap: 14, marginBottom: 10 }}>
          <span className={'badge ' + ST[o.status][1]}>{ST[o.status][0]}</span><span>Opened {fmtDate(o.created_at)} {clock(o.created_at)}</span>
          {o.paid_at && <span>Paid {clock(o.paid_at)}</span>}{o.waiter && <span>Waiter: {o.waiter.name}</span>}
          {o.customer_phone && <span>{o.customer_name} {o.customer_phone}</span>}
        </div>
        {o.cancel_reason && <p className="err" style={{ marginBottom: 8 }}>Cancelled: {o.cancel_reason}</p>}
        <table className="t">
          <tbody>{o.items.map(l => <tr key={l.id} style={l.void ? { opacity: .5, textDecoration: 'line-through' } : null}>
            <td>{l.name}{l.void ? ` (void: ${l.void_reason})` : ''}</td><td className="r">×{l.qty}</td><td className="r">{rs(l.price * l.qty)}</td></tr>)}</tbody>
          <tbody>
            <tr><td colSpan="2">Subtotal</td><td className="r">{rs(o.subtotal)}</td></tr>
            {o.discount > 0 && <tr><td colSpan="2">Discount</td><td className="r">− {rs(o.discount)}</td></tr>}
            {o.tax > 0 && <tr><td colSpan="2">GST</td><td className="r">{rs(o.tax)}</td></tr>}
            <tr className="tot"><td colSpan="2">Total</td><td className="r">{rs(o.total)}</td></tr>
            {o.payments.map(p => <tr key={p.id}><td colSpan="2" style={{ textTransform: 'uppercase', fontSize: 12 }}>Paid · {p.mode}{p.change_due ? ` (change ${rs(p.change_due)})` : ''}</td><td className="r">{rs(p.amount)}</td></tr>)}
          </tbody>
        </table>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
          {(o.status === 'open' || o.status === 'billed') && <button className="btn" onClick={() => nav(`/table/${o.table_id}`)}>Open table</button>}
          {o.status !== 'cancelled' && <button className="btn pri" onClick={() => run(async () => printBill(await get(`/orders/${o.id}`), settings, { estimate: !o.bill_no }))}><Icon name="print" />{o.bill_no ? 'Reprint bill' : 'Print estimate'}</button>}
        </div>
      </>}
    </Modal>
  );
}
