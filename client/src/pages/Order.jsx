import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { get, patch, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useData, useSettings } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { Confirm, Modal, Prompt, Spinner, Veg, useAction, useToast } from '../components/ui.jsx';
import { AnimatePresence, motion } from 'motion/react';
import { AnimatedNumber, Pop, Seg, Skeleton, Stagger, itemV, spring, hover } from '../components/motion.jsx';
import SettleModal from '../components/Settle.jsx';
import { printBill, printKot } from '../components/print.js';
import { clock, rs, since } from '../util.js';
import './order.css';

export const autoPrintKot = () => localStorage.getItem('almadina.kotPrinter') === '1';

export default function Order() {
  const { tableId } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const settings = useSettings();
  const [data, , err, setData] = useData(`/tables/${tableId}/orders`, ['board']);
  const [menu] = useData('/menu', ['menu']);
  const [activeId, setActiveId] = useState(null);
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState('');
  const [parcelMode, setParcelMode] = useState(false);
  const [modal, setModal] = useState(null);
  const [showBill, setShowBill] = useState(false);
  const [run, busy] = useAction();
  const queue = useRef(Promise.resolve());

  const table = data?.table;
  const orders = data?.orders || [];
  const order = orders.find(o => o.id === activeId) || orders[0] || null;
  const isParcelTable = table?.kind === 'parcel';

  const replace = o => {
    setData(d => {
      const keep = o.status === 'open' || o.status === 'billed';
      const others = d.orders.filter(x => x.id !== o.id);
      return { ...d, orders: keep ? [...others, o].sort((a, b) => a.sub_label.localeCompare(b.sub_label)) : others };
    });
    if (o.status === 'open' || o.status === 'billed') setActiveId(o.id);
  };

  // Taps on menu items are queued so fast taps never create two orders.
  const add = item => {
    queue.current = queue.current.then(async () => {
      try {
        let o = order && (data.orders.find(x => x.id === order.id) || order);
        if (!o) { o = await post(`/tables/${tableId}/open`); replace(o); }
        replace(await post(`/orders/${o.id}/items`, { items: [{ item_id: item.id, qty: 1, is_parcel: parcelMode && !isParcelTable }] }));
      } catch (e) { toast(e.message, 'error'); }
    });
  };

  const cats = menu?.categories || [];
  const items = useMemo(() => {
    const list = menu?.items || [];
    const s = q.trim().toLowerCase();
    if (s) return list.filter(i => i.name.toLowerCase().includes(s) || (i.code || '').toLowerCase() === s);
    const c = cat ?? cats[0]?.id;
    return list.filter(i => i.category_id === c);
  }, [menu, q, cat, cats]);
  const qtyOf = useMemo(() => {
    const m = {};
    (order?.items || []).forEach(l => { if (!l.void) m[l.item_id] = (m[l.item_id] || 0) + l.qty; });
    return m;
  }, [order]);

  if (err) return <><Top title="Table" back={() => nav('/tables')} /><div className="content"><p className="err">{err.message}</p></div></>;
  if (!data || !menu) return <div className="content"><Skeleton rows={3} cols={4} height={116} /></div>;

  const unsent = order ? order.items.filter(l => !l.kot_id && !l.void) : [];
  const count = order ? order.items.filter(l => !l.void).reduce((s, l) => s + l.qty, 0) : 0;

  const sendKot = () => run(async () => {
    const r = await post(`/orders/${order.id}/kot`);
    replace(r.order);
    if (autoPrintKot()) printKot(r.kot, settings);
    toast(`KOT #${r.kot.kot_no} sent to kitchen`, 'ok');
  });
  const doBill = () => run(async () => {
    const r = await post(`/orders/${order.id}/bill`);
    replace(r.order);
    if (r.kot && autoPrintKot()) printKot(r.kot, settings);
    printBill(r.order, settings);
  });
  const split = () => run(async () => { const o = await post(`/tables/${tableId}/open`, { split: true }); replace(o); toast(`Split bill ${o.sub_label} added`); });
  const afterClose = o => {
    const left = orders.filter(x => x.id !== o.id);
    replace(o);
    if (!left.length) nav('/tables'); else setActiveId(left[0].id);
  };

  const title = table ? `${isParcelTable ? 'Parcel ' : ''}${table.name}` : '';
  return <>
    <Top title={title} back={() => nav('/tables')}
      sub={order ? [table.area, order.guests && `${order.guests} guests`, order.waiter && `Waiter: ${order.waiter.name}`, `Started ${clock(order.created_at)} (${since(order.created_at)})`].filter(Boolean).join(' · ') : `${table.area} · Seats ${table.capacity} · New order`}>
      {order && <>
        <button className="btn sm hide-m" onClick={() => setModal('info')}><Icon name="user" />Guests & customer</button>
        <button className="btn sm hide-m" onClick={() => setModal('move')}><Icon name="move" />Move</button>
      </>}
    </Top>
    <div className="op">
      {/* categories */}
      <nav className="op-cats">
        {cats.map(c => { const on = (cat ?? cats[0]?.id) === c.id && !q; return <button key={c.id} className={on ? 'on' : ''} onClick={() => { setCat(c.id); setQ(''); }}>
          {on && <motion.span layoutId="cat-active" className="cat-pill" transition={spring} />}
          {c.name}<em>{menu.items.filter(i => i.category_id === c.id).length}</em></button>; })}
      </nav>
      {/* items */}
      <div className="op-items">
        <div className="row op-head">
          <div className="search grow"><Icon name="search" /><input placeholder="Search dish or short code (e.g. CMH)" value={q} onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && items.length === 1) { add(items[0]); setQ(''); } }} /></div>
          {!isParcelTable && <Seg id="dinein" value={parcelMode} onChange={setParcelMode} options={[[false, 'Dine-in'], [true, 'Parcel']]} />}
        </div>
        <Stagger key={q ? 'search' : (cat ?? 'first')} className="op-grid">
          {items.map(i => <ItemTile key={i.id} i={i} qty={qtyOf[i.id]} onAdd={() => add(i)} />)}
          {!items.length && <div className="empty">No dishes found</div>}
        </Stagger>
      </div>
      {/* bill */}
      <section className={'op-bill' + (showBill ? ' open' : '')}>
        <div className="bh">
          <div className="row show-m" style={{ marginBottom: 10 }}><button className="btn sm" onClick={() => setShowBill(false)}><Icon name="back" />Menu</button><b className="grow">{title}</b></div>
          <div className="subt">
            {orders.map(o => <motion.button layout key={o.id} className={o.id === order?.id ? 'on' : ''} onClick={() => setActiveId(o.id)} initial={{ opacity: 0, scale: .9 }} animate={{ opacity: 1, scale: 1 }}>
              {o.id === order?.id && <motion.span layoutId="subt-active" className="subt-pill" transition={spring} />}
              {table.name}{orders.length > 1 || o.sub_label !== 'A' ? '-' + o.sub_label : ''}<small>{rs(o.total)}</small>{o.status === 'billed' && <i className="bp" title="Bill printed" />}</motion.button>)}
            {order && count > 0 && <button className="add" title="Split: start a separate bill on this table" onClick={split}><Icon name="split" size={16} /></button>}
          </div>
        </div>
        <div className="lines">
          {!order || !order.items.length ? <motion.div className="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><EmptyPlate />Tap dishes on the left to add them.<br />They stay here until you send them to the kitchen.</motion.div> : <AnimatePresence initial={false}>
            {order.kots.map(k => {
              const ls = order.items.filter(l => l.kot_id === k.id);
              return (
                <motion.div key={k.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .35 }}>
                  <div className="kh"><span>KOT #{k.kot_no} · {clock(k.created_at)}</span>
                    <span className={'badge ' + (k.status === 'ready' ? 'b-green' : k.status === 'served' ? 'b-gray' : 'b-amber')}>{k.status === 'new' ? 'Sent' : k.status === 'preparing' ? 'Cooking' : k.status === 'ready' ? 'Ready' : 'Served'}</span></div>
                  {ls.map(l => <Line key={l.id} l={l} canVoid={can('void')} onVoid={() => setModal({ void: l })} />)}
                </motion.div>
              );
            })}
            {unsent.length > 0 && <motion.div key="new" layout exit={{ opacity: 0, y: -16, transition: { duration: .25 } }}>
              <div className="kh"><span>New items</span><span className="badge b-red">Not sent</span></div>
              <AnimatePresence initial={false}>
                {unsent.map(l => <Line key={l.id} l={l} editable
                  onQty={qty => run(async () => replace(await patch(`/lines/${l.id}`, { qty })))}
                  onNote={() => setModal({ note: l })} />)}
              </AnimatePresence>
            </motion.div>}
          </AnimatePresence>}
        </div>
        {order && <div className="tot">
          <div className="tr"><span>Subtotal ({count} items)</span><span>{rs(order.subtotal)}</span></div>
          {can('settle') ? <div className="tr"><button className="link" onClick={() => setModal('discount')}>{order.discount ? `Discount${order.discount_type === 'percent' ? ` ${order.discount_value}%` : ''}` : '+ Add discount'}</button><span>− {rs(order.discount)}</span></div>
            : order.discount > 0 && <div className="tr"><span>Discount</span><span>− {rs(order.discount)}</span></div>}
          {Number(settings?.gst_rate) > 0 && <div className="tr"><span>GST {settings.gst_rate}%{settings.gst_inclusive === '1' ? ' (included)' : ''}</span><span>{rs(order.tax)}</span></div>}
          <div className="tr g"><span>Total</span><span>₹<AnimatedNumber value={order.total} duration={.5} /></span></div>
        </div>}
        {order && <div className="act">
          <AnimatePresence initial={false}>
            {unsent.length > 0 && <motion.button key="kot" className="btn dark lg send" disabled={busy} onClick={sendKot}
              initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 48 }} exit={{ opacity: 0, height: 0, marginTop: -8 }} transition={{ duration: .25 }}>
              <Icon name="send" /><span>Send to kitchen (<Pop k={unsent.reduce((s, l) => s + l.qty, 0)}>{unsent.reduce((s, l) => s + l.qty, 0)}</Pop>)</span></motion.button>}
          </AnimatePresence>
          {can('settle') && count > 0 && <div className="row">
            <button className="btn lg grow" disabled={busy} onClick={doBill}><Icon name="print" />{order.status === 'billed' ? 'Reprint bill' : 'Print bill'}</button>
            <button className="btn pri lg grow" disabled={busy} onClick={() => setModal('settle')}><span>Settle ₹<AnimatedNumber value={order.total} duration={.5} /></span></button>
          </div>}
          <div className="row more">
            <button className="btn sm ghost show-m" onClick={() => setModal('info')}><Icon name="user" />Guests</button>
            <button className="btn sm ghost show-m" onClick={() => setModal('move')}><Icon name="move" />Move</button>
            {count > 0 && <button className="btn sm ghost" onClick={() => printBill(order, settings, { estimate: true })}><Icon name="bill" />Estimate</button>}
            {order.kots.length > 0 && <button className="btn sm ghost" onClick={() => setModal('reprintKot')}><Icon name="print" />KOT</button>}
            <button className="btn sm ghost danger" onClick={() => setModal('cancel')}><Icon name="trash" />Cancel</button>
          </div>
        </div>}
      </section>
      {/* mobile bottom bar */}
      <AnimatePresence>{!showBill && count > 0 && <motion.button className="op-mbar show-m" onClick={() => setShowBill(true)}
        initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }} transition={spring}>
        <div><small>{count} items{unsent.length ? ` · ${unsent.length} not sent` : ''}</small><b>₹<AnimatedNumber value={order?.total || 0} duration={.5} /></b></div>
        <span>View order ›</span>
      </motion.button>}</AnimatePresence>
    </div>

    {modal === 'settle' && <SettleModal order={order} settings={settings} onClose={() => setModal(null)} onDone={o => { setModal(null); afterClose(o); }} />}
    {modal === 'discount' && <DiscountModal order={order} onClose={() => setModal(null)} onSave={(type, value) => run(async () => { replace(await post(`/orders/${order.id}/discount`, { type, value })); setModal(null); })} />}
    {modal === 'info' && <InfoModal order={order} onClose={() => setModal(null)} onSave={b => run(async () => { replace(await patch(`/orders/${order.id}`, b)); setModal(null); })} />}
    {modal === 'move' && <MoveModal order={order} onClose={() => setModal(null)} onMove={t => run(async () => { const o = await post(`/orders/${order.id}/move`, { table_id: t.id }); setModal(null); toast(`Moved to ${t.name}`, 'ok'); nav(`/table/${o.table_id}`); })} />}
    {modal === 'reprintKot' && <Modal title="Print KOT again" onClose={() => setModal(null)} width={380}>
      <div className="stack">{order.kots.map(k => <button key={k.id} className="btn block" onClick={() => run(async () => { printKot(await get(`/kots/${k.id}`), settings); setModal(null); })}>KOT #{k.kot_no} · {clock(k.created_at)}</button>)}</div>
    </Modal>}
    {modal === 'cancel' && (order.kots.length
      ? <Prompt title="Cancel this order?" label={can('void') ? 'Reason (shown in the voids report)' : 'Food was already sent to the kitchen. Only a manager can cancel.'} required okText="Cancel order"
          onClose={() => setModal(null)} onSubmit={reason => run(async () => { const o = await post(`/orders/${order.id}/cancel`, { reason }); setModal(null); afterClose(o); })} />
      : <Confirm title="Cancel this order?" message="Nothing has been sent to the kitchen yet. The table will be freed." okText="Cancel order" danger
          onClose={() => setModal(null)} onOk={() => run(async () => { const o = await post(`/orders/${order.id}/cancel`); setModal(null); afterClose(o); })} />)}
    {modal?.note && <Prompt title={`Note for ${modal.note.name}`} label="Cooking note (goes on the KOT)" placeholder="e.g. less spicy, no onion" initial={modal.note.note || ''}
      onClose={() => setModal(null)} onSubmit={note => run(async () => { replace(await patch(`/lines/${modal.note.id}`, { note })); setModal(null); })} />}
    {modal?.void && <Prompt title={`Void ${modal.void.name} ×${modal.void.qty}?`} label="Reason (shown in the voids report)" required okText="Void item"
      onClose={() => setModal(null)} onSubmit={reason => run(async () => { replace(await post(`/lines/${modal.void.id}/void`, { reason })); setModal(null); })} />}
  </>;
}

function ItemTile({ i, qty, onAdd }) {
  const [bursts, setBursts] = useState([]);
  const tap = () => {
    const id = Math.random();
    setBursts(b => [...b, id]);
    setTimeout(() => setBursts(b => b.filter(x => x !== id)), 700);
    onAdd();
  };
  return (
    <motion.button variants={itemV} whileHover={i.available ? hover({ y: -3 }) : undefined} whileTap={i.available ? { scale: .94 } : undefined}
      className={'it' + (qty ? ' in' : '') + (!i.available ? ' out' : '')} disabled={!i.available} onClick={tap}>
      <AnimatePresence>{qty ? <motion.span className="q" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 20 }}><Pop k={qty}>{qty}</Pop></motion.span> : null}</AnimatePresence>
      <div className="row" style={{ gap: 6 }}><Veg veg={i.is_veg} />{i.code && <span className="code">{i.code}</span>}{!i.available && <span className="badge b-red">Out of stock</span>}</div>
      <div className="nm">{i.name}</div>
      {i.description && <div className="ds">{i.description}</div>}
      <div className="pr">{rs(i.price)}<span className="add"><Icon name="plus" size={16} /></span></div>
      <AnimatePresence>{bursts.map(b => <motion.span key={b} className="burst" initial={{ opacity: 1, y: 0, scale: .8 }} animate={{ opacity: 0, y: -46, scale: 1.2 }} exit={{ opacity: 0 }} transition={{ duration: .65, ease: 'easeOut' }}>+1</motion.span>)}</AnimatePresence>
      <AnimatePresence>{bursts.slice(-1).map(b => <motion.span key={'r' + b} className="ripple" initial={{ opacity: .45, scale: 0 }} animate={{ opacity: 0, scale: 2.4 }} transition={{ duration: .6 }} />)}</AnimatePresence>
    </motion.button>
  );
}

function EmptyPlate() {
  return (
    <svg className="plate" viewBox="0 0 120 90" aria-hidden="true">
      <ellipse cx="60" cy="70" rx="46" ry="10" />
      <path d="M18 66a42 42 0 0 1 84 0" />
      <path className="steam s1" d="M48 30c-6-8 6-12 0-20" /><path className="steam s2" d="M60 28c-6-8 6-12 0-20" /><path className="steam s3" d="M72 30c-6-8 6-12 0-20" />
    </svg>
  );
}

function Line({ l, editable, onQty, onNote, canVoid, onVoid }) {
  return (
    <motion.div layout="position" className={'ln' + (editable ? ' new' : '') + (l.void ? ' void' : '')}
      initial={{ opacity: 0, x: 28, height: 0 }} animate={{ opacity: 1, x: 0, height: 'auto' }} exit={{ opacity: 0, x: -28, height: 0, paddingTop: 0, paddingBottom: 0 }}
      transition={{ duration: .28, ease: [.22, 1, .36, 1] }}>
      <div className="n">{l.name}{l.is_parcel ? <span className="badge b-amber" style={{ marginLeft: 6 }}>Parcel</span> : null}
        {(l.note || editable) && <small onClick={editable ? onNote : undefined} className={editable ? 'clickable' : ''}>{l.note ? `» ${l.note}` : '+ note'}</small>}
        {l.void ? <small>Void: {l.void_reason}</small> : null}</div>
      {editable ? <div className="qty"><motion.button whileTap={{ scale: .8 }} onClick={() => onQty(l.qty - 1)} aria-label="Less"><Icon name="minus" size={14} /></motion.button><b><Pop k={l.qty}>{l.qty}</Pop></b><motion.button whileTap={{ scale: .8 }} onClick={() => onQty(l.qty + 1)} aria-label="More"><Icon name="plus" size={14} /></motion.button></div>
        : <span className="x">×{l.qty}</span>}
      <span className="a">{rs(l.price * l.qty)}</span>
      {!editable && !l.void && canVoid && <button className="vd" title="Void" onClick={onVoid}><Icon name="x" size={14} /></button>}
    </motion.div>
  );
}

function DiscountModal({ order, onClose, onSave }) {
  const [type, setType] = useState(order.discount_type || 'percent');
  const [v, setV] = useState(order.discount_value || '');
  return (
    <Modal title="Discount" onClose={onClose} width={400}>
      <div className="tabs" style={{ marginBottom: 12 }}><button className={type === 'percent' ? 'on' : ''} onClick={() => setType('percent')}>Percent %</button><button className={type === 'flat' ? 'on' : ''} onClick={() => setType('flat')}>Amount ₹</button></div>
      <input autoFocus type="number" min="0" value={v} onChange={e => setV(e.target.value)} placeholder={type === 'percent' ? 'e.g. 10' : 'e.g. 50'} />
      <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>{(type === 'percent' ? [5, 10, 15, 20] : [20, 50, 100]).map(x => <button key={x} className="chip" onClick={() => setV(x)}>{type === 'percent' ? `${x}%` : `₹${x}`}</button>)}</div>
      <div className="row" style={{ marginTop: 18, justifyContent: 'flex-end' }}>
        {order.discount > 0 && <button className="btn danger" onClick={() => onSave(null, 0)}>Remove</button>}
        <div className="grow" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" onClick={() => onSave(type, Number(v) || 0)}>Apply</button>
      </div>
    </Modal>
  );
}

function InfoModal({ order, onClose, onSave }) {
  const [f, setF] = useState({ guests: order.guests || '', customer_name: order.customer_name || '', customer_phone: order.customer_phone || '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Guests & customer" onClose={onClose} width={420}>
      <form className="stack" onSubmit={e => { e.preventDefault(); onSave(f); }}>
        <label className="f"><span>Guests</span><input type="number" min="0" value={f.guests} onChange={set('guests')} /></label>
        <label className="f"><span>Customer name</span><input value={f.customer_name} onChange={set('customer_name')} /></label>
        <label className="f"><span>Phone (for WhatsApp bill & repeat customers)</span><input inputMode="tel" value={f.customer_phone} onChange={set('customer_phone')} /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri">Save</button></div>
      </form>
    </Modal>
  );
}

function MoveModal({ order, onClose, onMove }) {
  const [board] = useData('/tables/board');
  return (
    <Modal title="Move this bill to…" onClose={onClose} width={560}>
      {!board ? <Spinner /> : board.map(a => (
        <div key={a.id} style={{ marginBottom: 12 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{a.name}</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {a.tables.filter(t => t.id !== order.table_id).map(t => <button key={t.id} className={'btn sm' + (t.status === 'free' ? '' : ' ghost')} onClick={() => onMove(t)}>{t.name}{t.status !== 'free' && <span className="muted"> (busy, add as split)</span>}</button>)}
          </div>
        </div>
      ))}
    </Modal>
  );
}
