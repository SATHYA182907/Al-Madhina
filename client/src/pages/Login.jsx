import { useEffect, useState } from 'react';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { initials } from '../util.js';
import './login.css';

export default function Login() {
  const { signIn } = useAuth();
  const [staff, setStaff] = useState(null);
  const [sel, setSel] = useState(null);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { get('/auth/staff').then(r => setStaff(r.staff)).catch(e => setErr(e.message)); }, []);

  const submit = async (p = pin) => {
    if (!sel || p.length < 4 || busy) return;
    setBusy(true); setErr('');
    try { signIn(await post('/auth/login', { user_id: sel.id, pin: p })); }
    catch (e) { setErr(e.message); setPin(''); }
    finally { setBusy(false); }
  };
  const press = d => { setErr(''); setPin(p => (p.length < 6 ? p + d : p)); };

  useEffect(() => {
    if (!sel) return;
    const k = e => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin(p => p.slice(0, -1));
      else if (e.key === 'Enter') submit();
      else if (e.key === 'Escape') { setSel(null); setPin(''); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  return (
    <div className="login">
      <div className="lg-brand">
        <img src="/logo-full.png" alt="Al Madina, Mandi & Grill Expert" />
      </div>
      <div className="lg-panel">
        {!sel ? <>
          <h1>Who's working?</h1>
          <p className="muted">Tap your name to log in</p>
          {err && <p className="err" style={{ marginTop: 12 }}>{err}</p>}
          <div className="lg-staff">
            {(staff || []).map(u => (
              <button key={u.id} onClick={() => { setSel(u); setPin(''); setErr(''); }}>
                <span className="av">{initials(u.name)}</span><b>{u.name}</b><small>{u.role}</small>
              </button>
            ))}
          </div>
        </> : <>
          <button className="btn sm ghost" onClick={() => { setSel(null); setPin(''); }}><Icon name="back" />Change user</button>
          <div className="lg-who"><span className="av">{initials(sel.name)}</span><div><b>{sel.name}</b><small>{sel.role}</small></div></div>
          <p className="muted">Enter your PIN</p>
          <div className={'lg-dots' + (err ? ' shake' : '')}>{[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
          <p className="err lg-err">{err || ' '}</p>
          <div className="lg-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)}>{d}</button>)}
            <button onClick={() => setPin(p => p.slice(0, -1))} aria-label="Delete">⌫</button>
            <button onClick={() => press('0')}>0</button>
            <button className="go" disabled={pin.length < 4 || busy} onClick={() => submit()} aria-label="Log in"><Icon name="check" size={24} /></button>
          </div>
        </>}
      </div>
    </div>
  );
}
