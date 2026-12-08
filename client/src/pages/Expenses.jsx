import { useState } from 'react';
import { del, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.js';
import { Top } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { Spinner, useAction } from '../components/ui.jsx';
import { rs, today, fmtDate } from '../util.js';

const CATS = ['Vegetables', 'Meat & chicken', 'Groceries', 'Gas', 'Staff salary / advance', 'Staff food & tea', 'Rent', 'Electricity', 'Packing material', 'Repairs', 'Other'];

export default function Expenses() {
  const { can } = useAuth();
  const [date, setDate] = useState(today());
  const [list, reload] = useData(`/expenses?date=${date}`);
  const [f, setF] = useState({ category: CATS[0], amount: '', note: '' });
  const [run, busy] = useAction();
  const save = e => {
    e.preventDefault();
    run(async () => { await post('/expenses', { ...f, date }); setF({ ...f, amount: '', note: '' }); reload(); }, 'Expense added');
  };
  return <>
    <Top title="Expenses" sub={`${fmtDate(date)} · ${rs((list || []).reduce((s, x) => s + x.amount, 0))} spent`}>
      <input className="top-date" type="date" value={date} max={today()} onChange={e => e.target.value && setDate(e.target.value)} style={{ width: 160 }} />
    </Top>
    <div className="content">
      <form className="card pad row wrap exp-form" style={{ marginBottom: 16, alignItems: 'flex-end' }} onSubmit={save}>
        <label className="f" style={{ width: 220 }}><span>Category</span><select value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>{CATS.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="f" style={{ width: 140 }}><span>Amount (₹)</span><input required type="number" min="1" step="0.01" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></label>
        <label className="f grow" style={{ minWidth: 200 }}><span>Note</span><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. 5 kg onions from market" /></label>
        <button className="btn pri" disabled={busy}><Icon name="plus" />Add expense</button>
      </form>
      <div className="card tscroll">
        {!list ? <Spinner /> : !list.length ? <div className="empty">No expenses on this day</div> :
          <table className="t"><thead><tr><th>Category</th><th>Note</th><th className="hide-s">Added by</th><th className="r">Amount</th><th /></tr></thead>
            <tbody>{list.map(x => <tr key={x.id}><td>{x.category}</td><td>{x.note}</td><td className="hide-s">{x.added_by}</td><td className="r"><b>{rs(x.amount)}</b></td>
              <td className="r">{can('void') && <button className="btn sm ghost danger" onClick={() => run(async () => { await del(`/expenses/${x.id}`); reload(); })} aria-label="Delete"><Icon name="trash" /></button>}</td></tr>)}</tbody></table>}
      </div>
    </div>
  </>;
}
