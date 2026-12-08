import { useEffect, useRef, useState } from 'react';
import { animate, motion, useReducedMotion } from 'motion/react';

export const spring = { type: 'spring', stiffness: 420, damping: 34, mass: .8 };
/** Hover lifts only where there is a real mouse; on touch screens a tapped card would stay lifted. */
export const canHover = typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
export const hover = v => (canHover ? v : undefined);
export const soft = { type: 'spring', stiffness: 260, damping: 28 };
const EASE = [0.22, 1, 0.36, 1];

/** Fade/slide wrapper used for every page. */
export function Page({ children }) {
  return (
    <motion.div className="page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: .28, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** Segmented control whose white pill slides between options. */
export function Seg({ id, value, onChange, options, className = '' }) {
  return (
    <div className={'tabs ' + className} role="tablist">
      {options.map(([k, label, count]) => (
        <button key={String(k)} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {value === k && <motion.span layoutId={`seg-${id}`} className="pill" transition={spring} />}
          {label}{count != null && <em>{count}</em>}
        </button>
      ))}
    </div>
  );
}

/* Staggered entrance: parent <Stagger> + children <Item>. Items added later fade in on their own. */
const parentV = { hidden: {}, show: { transition: { staggerChildren: .035, delayChildren: .04 } } };
export const itemV = {
  hidden: { opacity: 0, y: 14, scale: .97 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: .38, ease: EASE } }
};
export function Stagger({ as = 'div', children, ...rest }) {
  const C = motion[as];
  return <C variants={parentV} initial="hidden" animate="show" {...rest}>{children}</C>;
}
export function Item({ as = 'div', children, ...rest }) {
  const C = motion[as];
  return <C variants={itemV} {...rest}>{children}</C>;
}

/** Counts smoothly to `value` (on first show and whenever it changes). */
export function AnimatedNumber({ value, format = v => Math.round(v).toLocaleString('en-IN'), duration = .9 }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const from = useRef(reduce ? value : 0);
  useEffect(() => {
    if (reduce) { setShown(value); from.current = value; return; }
    const c = animate(from.current, value, { duration, ease: EASE, onUpdate: v => setShown(v) });
    from.current = value;
    return () => c.stop();
  }, [value, reduce, duration]);
  return <span className="num">{format(shown)}</span>;
}

/** Re-plays a little "pop" whenever `k` changes (quantities, totals). */
export function Pop({ k, children, className = '' }) {
  return (
    <motion.span key={k} className={'pop ' + className} initial={{ scale: 1.35, opacity: .4 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 18 }}>
      {children}
    </motion.span>
  );
}

export function Skeleton({ rows = 4, height = 64, cols = 1 }) {
  return (
    <div className="skel" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }} aria-label="Loading">
      {Array.from({ length: rows * cols }, (_, i) => <i key={i} style={{ height, animationDelay: `${(i % 6) * 80}ms` }} />)}
    </div>
  );
}

/** Drawn check mark used after a payment is settled. */
export function SuccessCheck() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <motion.circle cx="50" cy="50" r="44" fill="#E8F6EE" stroke="#1E9E5A" strokeWidth="5"
        initial={{ pathLength: 0, scale: .6, opacity: 0 }} animate={{ pathLength: 1, scale: 1, opacity: 1 }} transition={{ duration: .5, ease: EASE }} style={{ originX: '50%', originY: '50%' }} />
      <motion.path d="M30 52 L45 66 L71 37" fill="none" stroke="#1E9E5A" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: .4, delay: .35, ease: EASE }} />
    </svg>
  );
}
