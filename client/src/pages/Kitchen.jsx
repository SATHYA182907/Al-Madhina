import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { patch } from '../api.js';
import { useData, useSettings } from '../data.js';
import { useLive, useTick } from '../socket.js';
import { useAction } from '../components/ui.jsx';
import { printKot } from '../components/print.js';
import { beep } from '../components/beep.js';
import { minutesSince, since, clock } from '../util.js';
import './kitchen.css';

const STATION_NAMES = { mandi: 'Mandi', grill: 'Grill & Tandoor', chinese: 'Chinese', shawarma: 'Shawarma', indian: 'Indian', bar: 'Drinks & Desserts', kitchen: 'Kitchen' };
export const stationName = s => STATION_NAMES[s] || s;

export default function Kitchen() {
  const [kots, reload] = useData('/kots', ['kots']);
  const settings = useSettings();
  const now = useTick(15000);
  const [station, setStation] = useState(() => localStorage.getItem('almadina.station') || 'all');
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem('almadina.kotPrinter') === '1');
  const [sound, setSound] = useState(() => localStorage.getItem('almadina.kdsSound') !== '0');
  const [run] = useAction();
  const nav = useNavigate();
  const { can, signOut } = useAuth();

  useLive('kot:new', k => {
    if (!k) return;
    if (sound) beep();
    if (autoPrint) printKot(k, settings);
    reload();
  });

  const stations = useMemo(() => [...new Set((kots || []).flatMap(k => k.items.map(i => i.station)).filter(Boolean))], [kots]);
  const view = (kots || []).map(k => ({ ...k, items: k.items.filter(i => !i.void && (station === 'all' || i.station === station)) })).filter(k => k.items.length);
  const cooking = view.filter(k => k.status !== 'ready');
  const ready = view.filter(k => k.status === 'ready');
  const late = cooking.filter(k => minutesSince(k.created_at, now) >= 20).length;

  const setStatus = (k, status) => run(async () => { await patch(`/kots/${k.id}`, { status }); reload(); });
  const pick = s => { setStation(s); localStorage.setItem('almadina.station', s); };
  const toggle = (key, val, set) => { set(val); localStorage.setItem(key, val ? '1' : '0'); };

  return (
    <div className="kds">
      <header className="kds-top">
        <img src="/logo.png" alt="Al Madina" />
        <div><h1>Kitchen</h1><small>{cooking.length} to cook · {ready.length} ready{late ? ` · ${late} late` : ''}</small></div>
        <div className="kds-st">
          <button className={station === 'all' ? 'on' : ''} onClick={() => pick('all')}>All</button>
          {stations.map(s => <button key={s} className={station === s ? 'on' : ''} onClick={() => pick(s)}>{stationName(s)}</button>)}
        </div>
        <div className="grow" />
        <label className="kds-tg"><input type="checkbox" checked={sound} onChange={e => toggle('almadina.kdsSound', e.target.checked, setSound)} />Sound</label>
        <label className="kds-tg" title="Print every new KOT on the printer connected to this device"><input type="checkbox" checked={autoPrint} onChange={e => toggle('almadina.kotPrinter', e.target.checked, setAutoPrint)} />Auto-print KOTs here</label>
        {can('tables') ? <button className="kds-x" onClick={() => nav('/tables')}>← Tables</button> : <button className="kds-x" onClick={signOut}>Log out</button>}
        <div className="kds-clock">{new Date(now).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</div>
      </header>
      <div className="kds-body">
        <div className="kds-board">
          {!kots ? <p className="kds-empty">Loading…</p> : !cooking.length ? <p className="kds-empty">No orders to cook right now 👌</p> :
            cooking.map(k => <Ticket key={k.id} k={k} now={now} onStatus={s => setStatus(k, s)} />)}
        </div>
        <aside className="kds-ready">
          <h2>✓ Ready for pickup</h2>
          {!ready.length && <p className="kds-empty sm">Nothing waiting</p>}
          {ready.map(k => (
            <div key={k.id} className="tk rd">
              <div className="h"><div><b>{label(k)}</b><small>KOT #{k.kot_no} · ready {since(k.ready_at, now)} ago</small></div></div>
              <div className="rl">{k.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</div>
              <div className="f"><button className="b1" onClick={() => setStatus(k, 'preparing')}>Back</button><button className="b3" onClick={() => setStatus(k, 'served')}>Served</button></div>
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}

const label = k => `${k.type === 'parcel' ? 'Parcel ' : ''}${k.table_name || ''}${k.sub_label && k.sub_label !== 'A' ? '-' + k.sub_label : ''}`;

function Ticket({ k, now, onStatus }) {
  const m = minutesSince(k.created_at, now);
  const age = m >= 20 ? 'late' : m >= 10 ? 'warn' : 'ok';
  return (
    <div className={'tk ' + age}>
      <div className="h">
        <div><b>{label(k)}</b><small>KOT #{k.kot_no} · {clock(k.created_at)} · {k.created_by_name}</small>
          <span className={'tag' + (k.type === 'parcel' ? ' p' : '')}>{k.type === 'parcel' ? 'PARCEL' : 'DINE-IN'}</span></div>
        <span className="tm">{since(k.created_at, now)}</span>
      </div>
      <ul>{k.items.map(i => <li key={i.id}><span className="q">{i.qty}×</span><div>{i.name}{i.is_parcel ? <em> · PARCEL</em> : null}{i.note && <small>⚑ {i.note}</small>}</div></li>)}</ul>
      {k.note && <div className="kn">Note: {k.note}</div>}
      <div className="f">
        {k.status === 'new' ? <button className="b2" onClick={() => onStatus('preparing')}>Start cooking</button>
          : <><span className="cooking">Cooking…</span><button className="b3" onClick={() => onStatus('ready')}>✓ Ready</button></>}
      </div>
    </div>
  );
}
