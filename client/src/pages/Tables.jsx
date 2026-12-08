import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.js';
import { useOnline, useTick } from '../socket.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { useAction } from '../components/ui.jsx';
import { motion, AnimatePresence } from 'motion/react';
import { AnimatedNumber, Seg, Skeleton, Stagger, itemV, hover } from '../components/motion.jsx';
import { since, minutesSince } from '../util.js';
import './tables.css';

const STATUS = {
  free: { label: 'Free', cls: 'b-gray', dot: '#C9BBA8' },
  running: { label: 'Running', cls: 'b-amber', dot: 'var(--orange)' },
  billed: { label: 'Bill printed', cls: 'b-blue', dot: 'var(--blue)' }
};

export default function Tables() {
  const nav = useNavigate();
  const { can, user } = useAuth();
  const online = useOnline();
  const now = useTick(30000);
  const [board, , error] = useData('/tables/board', ['board']);
  const [kots] = useData(can('kitchen') ? '/kots' : null, ['kots']);
  const [area, setArea] = useState('all');
  const [mine, setMine] = useState(false);
  const [run, busy] = useAction();

  const tables = useMemo(() => (board || []).flatMap(a => a.tables), [board]);
  const counts = useMemo(() => tables.reduce((c, t) => ({ ...c, [t.status]: (c[t.status] || 0) + 1 }), {}), [tables]);
  const running = tables.reduce((s, t) => s + t.total, 0);
  const shown = (board || []).filter(a => area === 'all' || a.id === area);

  const parcel = () => run(async () => { const o = await post('/parcel'); nav(`/table/${o.table_id}`); });

  return <>
    <Top title="Tables" sub={new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}>
      <span className="chip hide-m"><span className={'dot' + (online ? ' live' : '')} style={{ background: online ? 'var(--green)' : 'var(--red)' }} />{online ? 'Live' : 'Reconnecting…'}</span>
      {can('order') && <button className="btn pri" onClick={parcel} disabled={busy}><Icon name="parcel" />New parcel</button>}
    </Top>
    <div className="content">
      {error && <p className="err">{error.message}</p>}
      {!board ? <Skeleton rows={3} cols={5} height={118} /> : (
        <div className="tb-wrap">
          <div>
            <div className="row wrap tb-bar">
              <Seg id="area" value={area} onChange={setArea} options={[['all', 'All', tables.length], ...board.map(a => [a.id, a.name, a.tables.length])]} />
              {user.role === 'waiter' && <button className={'chip' + (mine ? ' on-chip' : '')} onClick={() => setMine(m => !m)}>{mine ? '✓ ' : ''}My tables</button>}
              <div className="grow" />
              {Object.entries(STATUS).map(([k, s]) => <span key={k} className={'badge ' + s.cls}><span className="dot" style={{ background: s.dot }} />{s.label} <AnimatedNumber value={counts[k] || 0} duration={.5} /></span>)}
            </div>
            {shown.map(a => {
              const list = a.tables.filter(t => !mine || t.waiter === user.name);
              if (!list.length) return null;
              return (
                <motion.section key={a.id} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <div className="tb-sec">{a.name}<span>{a.tables.filter(t => t.status !== 'free').length} busy of {a.tables.length}</span></div>
                  <Stagger className={'tb-grid' + (a.kind === 'parcel' ? ' parcel' : '')}>
                    {list.map(t => <TableCard key={t.id} t={t} parcel={a.kind === 'parcel'} now={now} onClick={() => nav(`/table/${t.id}`)} />)}
                  </Stagger>
                </motion.section>
              );
            })}
          </div>
          <aside className="tb-side hide-m">
            <motion.div className="tb-hero" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .45, ease: [.22, 1, .36, 1] }}>
              <small>Running on tables now</small><b>₹<AnimatedNumber value={running} /></b><span>{(counts.running || 0) + (counts.billed || 0)} tables busy</span>
              <svg className="tb-hero-art" viewBox="0 0 120 80" aria-hidden="true"><path d="M10 60 Q60 80 110 60" /><path className="steam s1" d="M50 40c-6-8 6-12 0-22" /><path className="steam s2" d="M62 42c-6-8 6-12 0-22" /><path className="steam s3" d="M74 40c-6-8 6-12 0-22" /></svg>
            </motion.div>
            {kots && <motion.div className="card tb-kots" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .45, delay: .08, ease: [.22, 1, .36, 1] }}>
              <div className="row between"><span className="h2">Kitchen tickets</span><button className="btn sm ghost" onClick={() => nav('/kitchen')}>Open →</button></div>
              {!kots.length && <div className="empty">No pending tickets</div>}
              <AnimatePresence initial={false}>
              {kots.slice(0, 8).map(k => {
                const m = minutesSince(k.created_at, now);
                return (
                  <motion.div key={k.id} className="tb-ko" layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: .3 }}>
                    <span className="tn">{k.table_name}</span>
                    <div className="grow" style={{ minWidth: 0 }}><b>KOT #{k.kot_no}{k.sub_label !== 'A' ? ` · ${k.table_name}-${k.sub_label}` : ''}</b>
                      <small>{k.items.filter(i => !i.void).map(i => `${i.name} ×${i.qty}`).join(', ')}</small></div>
                    {k.status === 'ready' ? <span className="badge b-green">Ready</span> :
                      <span className="tm" style={{ color: m >= 20 ? 'var(--red-ink)' : m >= 10 ? 'var(--amber-ink)' : 'var(--green-ink)' }}>{m}m</span>}
                  </motion.div>
                );
              })}
              </AnimatePresence>
            </motion.div>}
          </aside>
        </div>
      )}
    </div>
  </>;
}

function TableCard({ t, parcel, now, onClick }) {
  const s = STATUS[t.status];
  const free = t.status === 'free';
  return (
    <motion.button variants={itemV} layout="position" whileHover={hover({ y: -4 })} whileTap={{ scale: .97 }} className={`tc ${t.status}`} onClick={onClick}>
      {t.status === 'running' && <span className="tc-glow" />}
      <div className="row between"><span className="n">{t.name}</span><span className={'badge ' + s.cls}>{parcel && t.status === 'running' ? 'Packing' : s.label}</span></div>
      {free ? <>
        {!parcel && <div className="meta"><span><Icon name="user" size={13} />Seats {t.capacity}</span></div>}
        <div className="hint">{parcel ? 'New parcel' : 'Tap to start order'}</div>
      </> : <>
        {!parcel && <div className="meta">
          <span><Icon name="user" size={13} />{t.guests ? `${t.guests}/${t.capacity}` : `–/${t.capacity}`}</span>
          <span><Icon name="clock" size={13} />{since(t.started, now)}</span>
          {t.orders.length > 1 && <span className="split">SPLIT {t.orders.length}</span>}
          {t.orders.some(o => o.unsent) && <span className="unsent" title="Items not sent to kitchen">●</span>}
        </div>}
        <div className="r3"><span className="amt">₹<AnimatedNumber value={t.total} duration={.6} /></span><span className="w">{t.waiter || ''}</span></div>
      </>}
    </motion.button>
  );
}
