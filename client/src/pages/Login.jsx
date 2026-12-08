import { useEffect, useState } from 'react';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { initials } from '../util.js';
import { AnimatePresence, motion } from 'motion/react';
import { Stagger, itemV, hover } from '../components/motion.jsx';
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
        <span className="lg-orb o1" /><span className="lg-orb o2" /><span className="lg-orb o3" />
        <motion.img src="/logo-full-light.png" alt="Al Madina, Mandi & Grill Expert"
          initial={{ opacity: 0, scale: .85, filter: 'blur(8px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} transition={{ duration: .9, ease: [.22, 1, .36, 1] }} />
        <motion.p className="lg-tl" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .6, duration: .6 }}>Point of sale · Tables · Kitchen · Reports</motion.p>
      </div>
      <div className="lg-panel"><AnimatePresence mode="wait">
        {!sel ? <motion.div key="pick" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: .3 }}>
          <h1>Who's working?</h1>
          <p className="muted">Tap your name to log in</p>
          {err && <p className="err" style={{ marginTop: 12 }}>{err}</p>}
          {staff && <Stagger className="lg-staff">
            {staff.map(u => (
              <motion.button variants={itemV} whileHover={hover({ y: -4 })} whileTap={{ scale: .96 }} key={u.id} onClick={() => { setSel(u); setPin(''); setErr(''); }}>
                <span className="av">{initials(u.name)}</span><b>{u.name}</b><small>{u.role}</small>
              </motion.button>
            ))}
          </Stagger>}
        </motion.div> : <motion.div key="pin" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: .3 }}>
          <button className="btn sm ghost" onClick={() => { setSel(null); setPin(''); }}><Icon name="back" />Change user</button>
          <div className="lg-who"><span className="av">{initials(sel.name)}</span><div><b>{sel.name}</b><small>{sel.role}</small></div></div>
          <p className="muted">Enter your PIN</p>
          <div className={'lg-dots' + (err ? ' shake' : '')}>{[0, 1, 2, 3, 4, 5].map(i => <motion.i key={i} className={i < pin.length ? 'on' : ''} animate={i < pin.length ? { scale: [1, 1.35, 1] } : { scale: 1 }} transition={{ duration: .25 }} />)}</div>
          <p className="err lg-err">{err || ' '}</p>
          <div className="lg-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <motion.button whileTap={{ scale: .9 }} key={d} onClick={() => press(d)}>{d}</motion.button>)}
            <motion.button whileTap={{ scale: .9 }} onClick={() => setPin(p => p.slice(0, -1))} aria-label="Delete">⌫</motion.button>
            <motion.button whileTap={{ scale: .9 }} onClick={() => press('0')}>0</motion.button>
            <motion.button whileTap={{ scale: .9 }} className="go" disabled={pin.length < 4 || busy} onClick={() => submit()} aria-label="Log in"><Icon name="check" size={24} /></motion.button>
          </div>
        </motion.div>}
      </AnimatePresence></div>
    </div>
  );
}
