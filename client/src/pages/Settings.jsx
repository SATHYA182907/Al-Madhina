import { useEffect, useState } from 'react';
import { get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { setSettingsCache, useData } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { Modal, Spinner, useAction } from '../components/ui.jsx';
import { Toggle } from './Menu.jsx';
import { AnimatePresence, motion } from 'motion/react';
import { Seg } from '../components/motion.jsx';

const ROLE_INFO = {
  admin: 'Owner: everything, including staff and settings',
  manager: 'Billing, voids & cancellations, menu, reports',
  cashier: 'Tables, billing & payments, day close',
  waiter: 'Take orders and send them to the kitchen',
  kitchen: 'Kitchen screen only'
};

export default function Settings() {
  const [tab, setTab] = useState('shop');
  return <>
    <Top title="Settings"><Seg id="settings" value={tab} onChange={setTab} options={[['shop', 'Restaurant & bill'], ['floor', 'Tables'], ['staff', 'Staff']]} /></Top>
    <div className="content"><AnimatePresence mode="wait"><motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: .22 }}>{tab === 'shop' ? <Shop /> : tab === 'floor' ? <Floor /> : <Staff />}</motion.div></AnimatePresence></div>
  </>;
}

function Shop() {
  const [f, setF] = useState(null);
  const [run, busy] = useAction();
  useEffect(() => { get('/settings').then(setF); }, []);
  if (!f) return <Spinner />;
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card pad stack" style={{ maxWidth: 680 }} onSubmit={e => { e.preventDefault(); run(async () => { const s = await put('/settings', f); setSettingsCache(s); setF(s); }, 'Settings saved'); }}>
      <span className="h2">Printed on the bill</span>
      <div className="grid2">
        <label className="f"><span>Restaurant name</span><input value={f.restaurant_name} onChange={set('restaurant_name')} /></label>
        <label className="f"><span>Tagline</span><input value={f.tagline} onChange={set('tagline')} /></label>
      </div>
      <label className="f"><span>Address</span><textarea rows="2" value={f.address} onChange={set('address')} /></label>
      <div className="grid2">
        <label className="f"><span>Phone</span><input value={f.phone} onChange={set('phone')} /></label>
        <label className="f"><span>GSTIN (leave empty if not registered)</span><input value={f.gstin} onChange={set('gstin')} /></label>
      </div>
      <label className="f"><span>Bill footer</span><input value={f.bill_footer} onChange={set('bill_footer')} /></label>
      <span className="h2" style={{ marginTop: 20 }}>Tax</span>
      <div className="grid2">
        <label className="f"><span>GST rate % (0 = no GST)</span><input type="number" min="0" max="28" step="0.5" value={f.gst_rate} onChange={set('gst_rate')} /></label>
        <label className="f"><span>Menu prices…</span><select value={f.gst_inclusive} onChange={set('gst_inclusive')}><option value="0">do not include GST (added on top)</option><option value="1">already include GST</option></select></label>
      </div>
      <span className="h2" style={{ marginTop: 20 }}>Printer</span>
      <label className="f" style={{ maxWidth: 320 }}><span>Receipt paper width</span><select value={f.print_width} onChange={set('print_width')}><option value="80">80 mm (3 inch)</option><option value="58">58 mm (2 inch)</option></select></label>
      <p className="muted" style={{ fontSize: 12.5 }}>Bills print through the browser. On the billing computer, set the thermal printer as the default printer and turn off headers/footers and margins in the print dialog once.</p>
      <div><button className="btn pri" disabled={busy}>Save settings</button></div>
    </form>
  );
}

function Floor() {
  const [d, reload] = useData('/areas');
  const [modal, setModal] = useState(null);
  const [run] = useAction();
  if (!d) return <Spinner />;
  return <>
    <div className="row" style={{ marginBottom: 14 }}><button className="btn" onClick={() => setModal({ area: { name: '', kind: 'dine' } })}><Icon name="plus" />Add area</button></div>
    <div className="stack">{d.areas.map(a => (
      <div key={a.id} className="card pad" style={!a.active ? { opacity: .55 } : null}>
        <div className="row wrap"><span className="h2">{a.name}</span><span className="badge b-gray">{a.kind === 'parcel' ? 'Parcel / takeaway slots' : 'Dine-in'}</span>
          <div className="grow" />
          <button className="btn sm" onClick={() => setModal({ area: a })}><Icon name="edit" />Edit area</button>
          <button className="btn sm pri" onClick={() => setModal({ table: { area_id: a.id, name: '', capacity: a.kind === 'parcel' ? 1 : 4, active: 1 } })}><Icon name="plus" />Add {a.kind === 'parcel' ? 'slot' : 'table'}</button></div>
        <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
          {d.tables.filter(t => t.area_id === a.id).map(t => <button key={t.id} className="btn sm" style={!t.active ? { opacity: .45, textDecoration: 'line-through' } : null} onClick={() => setModal({ table: t })}>
            {t.name}{a.kind !== 'parcel' && <span className="muted">· {t.capacity}</span>}</button>)}
        </div>
      </div>))}</div>
    {modal?.area && <AreaModal a={modal.area} onClose={() => setModal(null)} onSave={f => run(async () => { if (f.id) await put(`/areas/${f.id}`, f); else await post('/areas', f); setModal(null); reload(); }, 'Saved')} />}
    {modal?.table && <TableModal t={modal.table} areas={d.areas} onClose={() => setModal(null)} onSave={f => run(async () => { if (f.id) await put(`/tables/${f.id}`, f); else await post('/tables', f); setModal(null); reload(); }, 'Saved')} />}
  </>;
}

function AreaModal({ a, onClose, onSave }) {
  const [f, setF] = useState({ active: 1, sort: 0, ...a });
  return <Modal title={a.id ? 'Edit area' : 'New area'} onClose={onClose} width={400}>
    <form className="stack" onSubmit={e => { e.preventDefault(); onSave({ ...f, sort: Number(f.sort) || 0 }); }}>
      <label className="f"><span>Name</span><input required autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. AC Hall, Terrace" /></label>
      <label className="f"><span>Type</span><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="dine">Dine-in tables</option><option value="parcel">Parcel / takeaway slots</option></select></label>
      {a.id && <div className="row" style={{ gap: 18 }}><label className="row" style={{ gap: 6 }}><Toggle on={!!f.active} onChange={v => setF({ ...f, active: v ? 1 : 0 })} />In use</label>
        <label className="row" style={{ gap: 6 }}>Order<input type="number" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value })} style={{ width: 70 }} /></label></div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri">Save</button></div>
    </form>
  </Modal>;
}

function TableModal({ t, areas, onClose, onSave }) {
  const [f, setF] = useState({ sort: 0, ...t });
  return <Modal title={t.id ? `Edit ${t.name}` : 'New table'} onClose={onClose} width={400}>
    <form className="stack" onSubmit={e => { e.preventDefault(); onSave({ ...f, capacity: Number(f.capacity) || 1, area_id: Number(f.area_id), sort: Number(f.sort) || 0 }); }}>
      <div className="grid2">
        <label className="f"><span>Name</span><input required autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. T11" /></label>
        <label className="f"><span>Seats</span><input type="number" min="1" value={f.capacity} onChange={e => setF({ ...f, capacity: e.target.value })} /></label>
      </div>
      <label className="f"><span>Area</span><select value={f.area_id} onChange={e => setF({ ...f, area_id: e.target.value })}>{areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      {t.id && <div className="row" style={{ gap: 18 }}><label className="row" style={{ gap: 6 }}><Toggle on={!!f.active} onChange={v => setF({ ...f, active: v ? 1 : 0 })} />In use</label>
        <label className="row" style={{ gap: 6 }}>Order<input type="number" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value })} style={{ width: 70 }} /></label></div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri">Save</button></div>
    </form>
  </Modal>;
}

function Staff() {
  const { user } = useAuth();
  const [list, reload] = useData('/users');
  const [edit, setEdit] = useState(null);
  const [run] = useAction();
  if (!list) return <Spinner />;
  return <>
    <div className="row" style={{ marginBottom: 14 }}><button className="btn pri" onClick={() => setEdit({ name: '', role: 'waiter', pin: '', active: 1 })}><Icon name="plus" />Add staff</button></div>
    <div className="card tscroll"><table className="t">
      <thead><tr><th>Name</th><th>Role</th><th>Can do</th><th>Status</th><th /></tr></thead>
      <tbody>{list.map(u => <tr key={u.id} style={!u.active ? { opacity: .5 } : null}>
        <td><b>{u.name}</b>{u.id === user.id && <span className="muted"> (you)</span>}</td><td style={{ textTransform: 'capitalize' }}>{u.role}</td>
        <td className="muted" style={{ fontSize: 12.5 }}>{ROLE_INFO[u.role]}</td>
        <td>{u.active ? <span className="badge b-green">Active</span> : <span className="badge b-gray">Disabled</span>}</td>
        <td className="r"><button className="btn sm" onClick={() => setEdit({ ...u, pin: '' })}><Icon name="edit" />Edit</button></td></tr>)}</tbody>
    </table></div>
    {edit && <Modal title={edit.id ? `Edit ${edit.name}` : 'New staff member'} onClose={() => setEdit(null)} width={440}>
      <form className="stack" onSubmit={e => { e.preventDefault(); run(async () => { const b = { ...edit }; if (!b.pin) delete b.pin; if (b.id) await put(`/users/${b.id}`, b); else await post('/users', b); setEdit(null); reload(); }, 'Saved'); }}>
        <label className="f"><span>Name</span><input required autoFocus value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
        <label className="f"><span>Role</span><select value={edit.role} onChange={e => setEdit({ ...edit, role: e.target.value })}>{Object.keys(ROLE_INFO).map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}: {ROLE_INFO[r]}</option>)}</select></label>
        <label className="f"><span>{edit.id ? 'New PIN (leave empty to keep the current PIN)' : 'PIN (4 to 6 digits)'}</span>
          <input inputMode="numeric" pattern="\d{4,6}" required={!edit.id} value={edit.pin} onChange={e => setEdit({ ...edit, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
        {edit.id && <label className="row" style={{ gap: 8 }}><Toggle on={!!edit.active} onChange={v => setEdit({ ...edit, active: v ? 1 : 0 })} />Can log in</label>}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn pri">Save</button></div>
      </form>
    </Modal>}
  </>;
}
