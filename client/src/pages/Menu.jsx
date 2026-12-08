import { useState } from 'react';
import { patch, post, put } from '../api.js';
import { useData } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { Modal, Spinner, Veg, useAction } from '../components/ui.jsx';
import { stationName } from './Kitchen.jsx';
import { rs } from '../util.js';
import { motion } from 'motion/react';
import { Skeleton, spring } from '../components/motion.jsx';

const STATIONS = ['mandi', 'grill', 'chinese', 'shawarma', 'indian', 'bar', 'kitchen'];

export default function Menu() {
  const [menu, reload] = useData('/menu?all=1', ['menu']);
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [editCat, setEditCat] = useState(null);
  const [run] = useAction();
  if (!menu) return <><Top title="Menu" /><div className="content"><Skeleton rows={6} height={44} /></div></>;

  const c = cat ?? menu.categories[0]?.id;
  const s = q.trim().toLowerCase();
  const items = menu.items.filter(i => (s ? i.name.toLowerCase().includes(s) || (i.code || '').toLowerCase() === s : i.category_id === c));
  const catName = id => menu.categories.find(x => x.id === id)?.name;

  return <>
    <Top title="Menu" sub={`${menu.items.filter(i => i.active).length} dishes in ${menu.categories.filter(x => x.active).length} categories`}>
      <button className="btn" onClick={() => setEditCat({ name: '', station: 'kitchen', active: 1 })}><Icon name="plus" />Category</button>
      <button className="btn pri" onClick={() => setEdit({ category_id: c, name: '', price: '', is_veg: 0, active: 1, available: 1, sort: 0 })}><Icon name="plus" />Dish</button>
    </Top>
    <div className="content">
      <div className="rp">
        <nav className="card rp-list">
          {menu.categories.map(x => <button key={x.id} className={c === x.id && !s ? 'on' : ''} onClick={() => { setCat(x.id); setQ(''); }} style={!x.active ? { opacity: .5 } : null}>
            {c === x.id && !s && <motion.span layoutId="menu-active" className="pill" transition={spring} />}{x.name} <span className="muted" style={{ fontWeight: 500 }}>· {menu.items.filter(i => i.category_id === x.id).length}</span></button>)}
        </nav>
        <div>
          <div className="row wrap" style={{ marginBottom: 12 }}>
            <div className="search m-full" style={{ width: 300 }}><Icon name="search" /><input placeholder="Search all dishes" value={q} onChange={e => setQ(e.target.value)} /></div>
            {!s && menu.categories.find(x => x.id === c) && <button className="btn sm" onClick={() => setEditCat(menu.categories.find(x => x.id === c))}><Icon name="edit" />Edit category</button>}
            {!s && <span className="muted" style={{ fontSize: 12.5 }}>KOTs go to: <b>{stationName(menu.categories.find(x => x.id === c)?.station)}</b></span>}
          </div>
          <div className="card tscroll">
            <table className="t hide-s">
              <thead><tr><th>Dish</th><th className="hide-s">Code</th>{s && <th>Category</th>}<th className="r">Price</th><th>In stock</th><th className="hide-s">Shown</th><th /></tr></thead>
              <tbody key={s ? 'q' : c}>{items.map((i, n) => (
                <motion.tr key={i.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(n, 15) * .025 }} style={!i.active ? { opacity: .5 } : null}>
                  <td><div className="row" style={{ gap: 8 }}><Veg veg={i.is_veg} /><div><b>{i.name}</b>{i.description && <div className="muted" style={{ fontSize: 12 }}>{i.description}</div>}</div></div></td>
                  <td className="hide-s">{i.code}</td>{s && <td>{catName(i.category_id)}</td>}
                  <td className="r"><b>{rs(i.price)}</b></td>
                  <td><Toggle on={!!i.available} onChange={v => run(async () => { await patch(`/items/${i.id}/available`, { available: v }); reload(); })} /></td>
                  <td className="hide-s">{i.active ? <span className="badge b-green">On menu</span> : <span className="badge b-gray">Hidden</span>}</td>
                  <td className="r"><button className="btn sm" onClick={() => setEdit(i)} aria-label={`Edit ${i.name}`}><Icon name="edit" /><span className="hide-s">Edit</span></button></td>
                </motion.tr>))}</tbody>
            </table>
            <div className="mlist show-s">{items.map((i, n) => (
              <motion.div key={i.id} className="mrow" style={!i.active ? { opacity: .5 } : null} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(n, 15) * .02 }}>
                <span className="mrow-main"><b className="row" style={{ gap: 7 }}><Veg veg={i.is_veg} /><span className="ell">{i.name}</span></b>
                  <small>{rs(i.price)}{i.code ? ` · ${i.code}` : ''}{s ? ` · ${catName(i.category_id)}` : ''}{!i.active ? ' · Hidden' : ''}{!i.available ? ' · Out of stock' : ''}</small></span>
                <Toggle on={!!i.available} onChange={v => run(async () => { await patch(`/items/${i.id}/available`, { available: v }); reload(); })} />
                <button className="btn sm" onClick={() => setEdit(i)} aria-label={`Edit ${i.name}`}><Icon name="edit" /></button>
              </motion.div>))}</div>
            {!items.length && <div className="empty">No dishes here yet</div>}
          </div>
        </div>
      </div>
    </div>
    {edit && <ItemModal item={edit} categories={menu.categories} onClose={() => setEdit(null)} onSave={f => run(async () => { if (f.id) await put(`/items/${f.id}`, f); else await post('/items', f); setEdit(null); reload(); }, 'Saved')} />}
    {editCat && <CatModal cat={editCat} onClose={() => setEditCat(null)} onSave={f => run(async () => { const r = f.id ? await put(`/categories/${f.id}`, f) : await post('/categories', f); setEditCat(null); setCat(r.id); reload(); }, 'Saved')} />}
  </>;
}

export function Toggle({ on, onChange }) {
  return <button role="switch" aria-checked={on} className={'tgl' + (on ? ' on' : '')} onClick={() => onChange(!on)}><i /></button>;
}

function ItemModal({ item, categories, onClose, onSave }) {
  const [f, setF] = useState(item);
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value });
  return (
    <Modal title={item.id ? 'Edit dish' : 'New dish'} onClose={onClose} width={480}>
      <form className="stack" onSubmit={e => { e.preventDefault(); onSave({ ...f, price: Number(f.price), sort: Number(f.sort) || 0, category_id: Number(f.category_id) }); }}>
        <label className="f"><span>Name</span><input required autoFocus value={f.name} onChange={set('name')} /></label>
        <div className="grid2">
          <label className="f"><span>Price (₹)</span><input required type="number" min="0" step="0.01" value={f.price} onChange={set('price')} /></label>
          <label className="f"><span>Short code (for quick search)</span><input value={f.code || ''} onChange={set('code')} maxLength={20} /></label>
        </div>
        <label className="f"><span>Category</span><select value={f.category_id} onChange={set('category_id')}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="f"><span>Description (optional)</span><input value={f.description || ''} onChange={set('description')} maxLength={200} /></label>
        <div className="row wrap" style={{ gap: 18 }}>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 18, height: 18 }} checked={!!f.is_veg} onChange={set('is_veg')} />Veg</label>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 18, height: 18 }} checked={!!f.available} onChange={set('available')} />In stock</label>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 18, height: 18 }} checked={!!f.active} onChange={set('active')} />Show on menu</label>
          <label className="row" style={{ gap: 6 }}>Order<input type="number" value={f.sort} onChange={set('sort')} style={{ width: 70 }} /></label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri">Save</button></div>
      </form>
    </Modal>
  );
}

function CatModal({ cat, onClose, onSave }) {
  const [f, setF] = useState(cat);
  return (
    <Modal title={cat.id ? 'Edit category' : 'New category'} onClose={onClose} width={420}>
      <form className="stack" onSubmit={e => { e.preventDefault(); onSave({ ...f, sort: Number(f.sort) || 0 }); }}>
        <label className="f"><span>Name</span><input required autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="f"><span>Kitchen station (filters the kitchen screen)</span>
          <select value={f.station} onChange={e => setF({ ...f, station: e.target.value })}>{STATIONS.map(s => <option key={s} value={s}>{stationName(s)}</option>)}</select></label>
        {cat.id && <div className="row" style={{ gap: 18 }}>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 18, height: 18 }} checked={!!f.active} onChange={e => setF({ ...f, active: e.target.checked ? 1 : 0 })} />Show on menu</label>
          <label className="row" style={{ gap: 6 }}>Order<input type="number" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value })} style={{ width: 70 }} /></label>
        </div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri">Save</button></div>
      </form>
    </Modal>
  );
}
