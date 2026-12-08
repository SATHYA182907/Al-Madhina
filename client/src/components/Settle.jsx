import { useRef, useState } from 'react';
import { post } from '../api.js';
import { Modal, useAction } from './ui.jsx';
import { Icon } from './icons.jsx';
import { printBill } from './print.js';
import { rs, billNo, tableLabel } from '../util.js';
import { motion } from 'motion/react';
import { SuccessCheck } from './motion.jsx';

const MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['split', 'Split']];

export default function SettleModal({ order: liveOrder, settings, onClose, onDone }) {
  // Keep the order as it was when the dialog opened: after payment the table refreshes and the live order goes away
  // while the success animation is still showing.
  const [order] = useState(liveOrder);
  const total = order.total;
  const [mode, setMode] = useState('cash');
  const [cash, setCash] = useState('');
  const [split, setSplit] = useState({ cash: '', upi: '', card: '' });
  const [print, setPrint] = useState(true);
  const [run, busy] = useAction();
  const [done, setDone] = useState(null);
  const fired = useRef(false);
  const finish = o => { if (!fired.current) { fired.current = true; onDone(o); } };

  const tendered = Number(cash) || 0;
  const change = Math.max(0, tendered - total);
  const splitSum = ['cash', 'upi', 'card'].reduce((s, k) => s + (Number(split[k]) || 0), 0);
  const quick = [...new Set([total, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, 2000].filter(v => v >= total))].slice(0, 4);

  const ok = mode === 'split' ? Math.abs(splitSum - total) < 0.01 : mode === 'cash' ? (!cash || tendered >= total) : true;

  const submit = () => run(async () => {
    let payments;
    if (mode === 'split') payments = ['cash', 'upi', 'card'].filter(k => Number(split[k]) > 0).map(k => ({ mode: k, amount: Number(split[k]) }));
    else payments = [{ mode, amount: total, tendered: mode === 'cash' && cash ? tendered : null }];
    const r = await post(`/orders/${order.id}/settle`, { payments });
    if (print) printBill(r.order, settings);
    setDone({ order: r.order, change: mode === 'cash' ? change : 0 });
    setTimeout(() => finish(r.order), 1100);
  });

  if (done) return (
    <Modal title={`Settle · ${tableLabel(order)}`} onClose={() => finish(done.order)} width={480}>
      <div className="success"><SuccessCheck />
        <motion.h3 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .45 }}>Payment received</motion.h3>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: .6 }}>{rs(total)} · Bill {billNo(done.order.bill_no)}{done.change > 0 ? ` · Return ${rs(done.change)}` : ''}</motion.p>
      </div>
    </Modal>
  );

  return (
    <Modal title={`Settle · ${tableLabel(order)}`} onClose={onClose} width={480}>
      <div className="due"><div><small>Amount to collect</small><b>{rs(total)}</b></div><div className="muted" style={{ textAlign: 'right', fontSize: 12 }}>Bill {billNo(order.bill_no)}<br />{order.items.filter(i => !i.void).length} lines</div></div>
      <div className="mm">{MODES.map(([k, l]) => <motion.button whileTap={{ scale: .94 }} key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}><Icon name={k} size={22} />{l}</motion.button>)}</div>

      {mode === 'cash' && <>
        <label className="f" style={{ marginTop: 14 }}><span>Cash received (optional, to work out change)</span>
          <input className="bigin" autoFocus type="number" inputMode="decimal" value={cash} onChange={e => setCash(e.target.value)} placeholder={String(total)}
            onKeyDown={e => e.key === 'Enter' && ok && submit()} /></label>
        <div className="row" style={{ gap: 6, marginTop: 8 }}>{quick.map(v => <button key={v} className="chip grow" onClick={() => setCash(String(v))}>{rs(v)}</button>)}</div>
        {tendered > 0 && (tendered >= total
          ? <motion.div className="chg" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}><span>Return to customer</span><b>{rs(change)}</b></motion.div>
          : <p className="err" style={{ marginTop: 10 }}>Received is {rs(total - tendered)} short</p>)}
      </>}
      {(mode === 'upi' || mode === 'card') && <p className="muted" style={{ marginTop: 14 }}>Collect {rs(total)} by {mode === 'upi' ? 'UPI (scan & confirm on the shop phone)' : 'card machine'}, then press Settle.</p>}
      {mode === 'split' && <div className="stack" style={{ marginTop: 14 }}>
        {['cash', 'upi', 'card'].map(k => <label key={k} className="row"><span style={{ width: 60, fontWeight: 600, textTransform: 'uppercase', fontSize: 12.5 }}>{k}</span>
          <input type="number" inputMode="decimal" value={split[k]} onChange={e => setSplit({ ...split, [k]: e.target.value })}
            placeholder={splitSum < total ? String(Math.round((total - (splitSum - (Number(split[k]) || 0))) * 100) / 100) : '0'} />
          {splitSum < total && <button type="button" className="chip" style={{ flex: 'none' }}
            onClick={() => setSplit({ ...split, [k]: String(Math.round((total - (splitSum - (Number(split[k]) || 0))) * 100) / 100) })}>Rest</button>}</label>)}
        <p className={Math.abs(splitSum - total) < 0.01 ? 'muted' : 'err'}>Entered {rs(splitSum)} of {rs(total)}{splitSum < total ? ` · ${rs(total - splitSum)} left` : splitSum > total ? ` · ${rs(splitSum - total)} too much` : ' ✓'}</p>
      </div>}

      <label className="row" style={{ marginTop: 16, gap: 8, fontSize: 13.5, fontWeight: 600 }}><input type="checkbox" checked={print} onChange={e => setPrint(e.target.checked)} style={{ width: 18, height: 18 }} />Print bill</label>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn lg" onClick={onClose}>Cancel</button>
        <button className="btn pri lg grow" disabled={!ok || busy} onClick={submit}>{print ? 'Print & settle' : 'Settle'} {rs(total)}</button>
      </div>
    </Modal>
  );
}
