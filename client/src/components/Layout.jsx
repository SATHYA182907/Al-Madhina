import { NavLink, useLocation, useOutlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Page, spring } from './motion.jsx';
import { useAuth } from '../auth.jsx';
import { Icon } from './icons.jsx';
import { initials } from '../util.js';
import { useLive } from '../socket.js';
import { useToast } from './ui.jsx';
import { beep } from './beep.js';

export const NAV = [
  { h: 'Operations' },
  { to: '/tables', label: 'Tables', icon: 'tables', perm: 'tables', mobile: true },
  { to: '/kitchen', label: 'Kitchen', icon: 'kitchen', perm: 'kitchen', mobile: true },
  { to: '/orders', label: 'Orders', icon: 'orders', perm: 'orders', mobile: true },
  { h: 'Management' },
  { to: '/dashboard', label: 'Dashboard', icon: 'dash', perm: 'dashboard', mobile: true },
  { to: '/reports', label: 'Reports', icon: 'reports', perm: 'reports' },
  { to: '/menu', label: 'Menu', icon: 'menu', perm: 'menu' },
  { to: '/expenses', label: 'Expenses', icon: 'exp', perm: 'expenses' },
  { to: '/settings', label: 'Settings', icon: 'set', perm: 'settings' }
];

export function homePath(can) {
  return NAV.find(n => n.to && can(n.perm))?.to || '/login';
}

export default function Layout() {
  const { user, can, signOut } = useAuth();
  const toast = useToast();
  const outlet = useOutlet();
  const { pathname } = useLocation();
  const section = pathname.split('/')[1] === 'table' ? pathname : pathname.split('/')[1];
  // Waiters and cashiers hear a chime when the kitchen marks food ready.
  useLive('kot:ready', k => {
    if (!k || !can('order') || can('kitchen') && user.role === 'kitchen') return;
    if (user.role === 'waiter' && k.created_by !== user.id) return;
    beep(3);
    toast(`🍽 Food ready: ${k.type === 'parcel' ? 'Parcel ' : ''}${k.table_name}${k.sub_label !== 'A' ? '-' + k.sub_label : ''} (KOT #${k.kot_no})`, 'ok');
  });
  const items = NAV.filter((n, i) => n.h ? NAV.slice(i + 1).find(x => x.h || can(x.perm))?.to : can(n.perm));
  return (
    <div className="app">
      <aside className="side">
        <motion.img className="logo" src="/logo-light.png" alt="Al Madina, Mandi & Grill Expert" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .5 }} />
        <div className="tag">Restaurant POS</div>
        <nav className="nav">
          {items.map((n, i) => n.h ? <div key={i} className="nav-h">{n.h}</div> :
            <NavLink key={n.to} to={n.to}>{({ isActive }) => <>
              {isActive && <motion.span layoutId="nav-active" className="nav-active" transition={spring} />}
              <span className="nav-ic"><Icon name={n.icon} /></span>{n.label}</>}</NavLink>)}
        </nav>
        <div className="me">
          <div className="av">{initials(user.name)}</div>
          <div><b>{user.name}</b><span>{user.role}</span></div>
          <button onClick={signOut} title="Log out" aria-label="Log out"><Icon name="logout" size={18} /></button>
        </div>
      </aside>
      <div className="main">
        <AnimatePresence mode="wait" initial={false}>
          <Page key={section}>{outlet}</Page>
        </AnimatePresence>
      </div>
      <nav className="mnav">
        {NAV.filter(n => n.mobile && can(n.perm)).map(n => <NavLink key={n.to} to={n.to}>{({ isActive }) => <>
          {isActive && <motion.span layoutId="mnav-active" className="nav-active" transition={spring} />}<Icon name={n.icon} />{n.label}</>}</NavLink>)}
        <button onClick={signOut}><Icon name="logout" />Log out</button>
      </nav>
    </div>
  );
}

/** Page header bar. */
export function Top({ title, sub, children, back }) {
  return (
    <header className="top">
      {back && <button className="btn sm" onClick={back} aria-label="Back" style={{ width: 36, height: 36, padding: 0 }}><Icon name="back" size={18} /></button>}
      <div style={{ minWidth: 0 }}><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
      <div className="grow" />
      {children}
    </header>
  );
}
