import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { rs } from '../util.js';
const EASE = [.22, 1, .36, 1];

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.floor(e.contentRect.width))));
    if (ref.current) { setW(Math.max(200, Math.floor(ref.current.clientWidth))); ro.observe(ref.current); }
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const nice = max => {
  if (max <= 0) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(max))), n = max / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
const short = v => (v >= 100000 ? `₹${(v / 100000).toFixed(v % 100000 ? 1 : 0)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `₹${v}`);

/** Single-series area chart with a crosshair + tooltip on hover/tap. */
export function AreaChart({ data, x, y, tip, height = 260 }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState(null);
  const small = W < 480;
  const L = small ? 40 : 48, R = small ? 12 : 26, T = 12, B = 28, H = small ? Math.min(height, 200) : height;
  const max = nice(Math.max(...data.map(d => d[y]), 0) * 1.1);
  const n = Math.max(data.length - 1, 1);
  const px = i => L + i * (W - L - R) / n, py = v => T + (H - T - B) * (1 - v / max);
  const pts = data.map((d, i) => [px(i), py(d[y])]);
  let path = '';
  pts.forEach(([a, b], i) => {
    if (!i) path = `M${a},${b}`;
    else { const [a0, b0] = pts[i - 1], c = (a0 + a) / 2; path += ` C${c},${b0} ${c},${b} ${a},${b}`; }
  });
  const ticks = [0, max / 3, (2 * max) / 3, max];
  const every = Math.ceil(data.length / Math.max(2, Math.floor((W - L) / 56)));
  const move = e => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) - L) / ((W - L - R) / n));
    setHover(i >= 0 && i < data.length ? i : null);
  };
  return (
    <div ref={ref} className="chart" style={{ position: 'relative', minHeight: H }}>
      {W > 0 && <svg width={W} height={H} onMouseMove={move} onMouseLeave={() => setHover(null)} onTouchStart={e => move(e.touches[0] ? { ...e, clientX: e.touches[0].clientX, currentTarget: e.currentTarget } : e)} role="img" aria-label="Sales chart">
        <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E8720C" stopOpacity=".26" /><stop offset="1" stopColor="#E8720C" stopOpacity="0" /></linearGradient></defs>
        {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={py(v)} y2={py(v)} stroke={i ? '#F0E9DF' : '#D9CDBD'} /><text x={L - 8} y={py(v) + 4} textAnchor="end" className="ax">{i ? short(Math.round(v)) : '0'}</text></g>)}
        {data.length > 1 && <g key={data.map(d => d[x]).join()}>
          <motion.path d={`${path} L${px(data.length - 1)},${py(0)} L${px(0)},${py(0)} Z`} fill="url(#ag)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: .8, delay: .5 }} />
          <motion.path d={path} fill="none" stroke="#E8720C" strokeWidth="2.75" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: EASE }} /></g>}
        {data.map((d, i) => i % every === 0 && <text key={i} x={px(i)} y={H - 8} textAnchor="middle" className="ax">{d[x]}</text>)}
        {hover != null && <><line x1={px(hover)} x2={px(hover)} y1={T} y2={py(0)} stroke="#1B1712" strokeDasharray="3 3" opacity=".4" />
          <motion.circle key={hover} cx={px(hover)} cy={py(data[hover][y])} r="6" fill="#E8720C" stroke="#fff" strokeWidth="2.5" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 20 }} /></>}
        <rect x={L} y={T} width={Math.max(0, W - L - R)} height={H - T - B} fill="transparent" />
      </svg>}
      {W > 0 && hover != null && <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} key={hover} className="tip" style={{ left: Math.max(0, Math.min(px(hover) + 14, W - 140)), top: Math.max(0, py(data[hover][y]) - 20) }}>{tip(data[hover])}</motion.div>}
    </div>
  );
}

export function Donut({ data, center, centerLabel }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const cx = 95, cy = 95, r = 82, ri = 58, gap = data.length > 1 ? 0.03 : 0;
  let a = -Math.PI / 2;
  const segs = total ? data.map(d => {
    const a2 = a + (2 * Math.PI * d.value) / total, s0 = a + gap / 2, s1 = Math.max(s0 + 0.001, a2 - gap / 2);
    a = a2;
    const p = (rr, t) => [cx + rr * Math.cos(t), cy + rr * Math.sin(t)], lg = s1 - s0 > Math.PI ? 1 : 0;
    if (s1 - s0 >= 2 * Math.PI - 0.01) return { ...d, full: true };
    const [x1, y1] = p(r, s0), [x2, y2] = p(r, s1), [x3, y3] = p(ri, s1), [x4, y4] = p(ri, s0);
    return { ...d, d: `M${x1},${y1} A${r},${r} 0 ${lg} 1 ${x2},${y2} L${x3},${y3} A${ri},${ri} 0 ${lg} 0 ${x4},${y4}Z` };
  }) : [];
  return (
    <div className="donut">
      <div className="donut-ring">
        <motion.svg viewBox="0 0 190 190" width="190" height="190" role="img" aria-label="Payment split" initial={{ rotate: -90, scale: .8, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} transition={{ duration: .9, ease: EASE }}>
          {!total && <circle cx={cx} cy={cy} r={(r + ri) / 2} fill="none" stroke="#F0E9DF" strokeWidth={r - ri} />}
          {segs.map(s => s.full ? <circle key={s.label} cx={cx} cy={cy} r={(r + ri) / 2} fill="none" stroke={s.color} strokeWidth={r - ri} /> : <motion.path key={s.label} d={s.d} fill={s.color} whileHover={{ scale: 1.05 }} style={{ originX: '95px', originY: '95px' }}><title>{s.label}: {rs(s.value)}</title></motion.path>)}
          <text x={cx} y={cy - 6} textAnchor="middle" className="ax">{centerLabel}</text>
          <text x={cx} y={cy + 16} textAnchor="middle" style={{ fontSize: 18, fontWeight: 800, fill: 'var(--ink)' }}>{center}</text>
        </motion.svg>
      </div>
      <div className="leg">{data.map(d => <div key={d.label}><span className="sw" style={{ background: d.color }} />{d.label}<b>{rs(d.value)}</b><em>{total ? Math.round((d.value / total) * 100) : 0}%</em></div>)}</div>
    </div>
  );
}

export function Bars({ data }) {
  const max = Math.max(...data.map(d => d.value), 1);
  return data.map((d, i) => (
    <div key={d.label} className="cb" title={`${d.label}: ${rs(d.value)}`}>
      <div className="l"><span>{d.label}</span><b>{rs(d.value)}<em>{Math.round(d.share)}%</em></b></div>
      <div className="bar"><motion.i initial={{ width: 0 }} animate={{ width: `${(d.value / max) * 100}%` }} transition={{ duration: .8, delay: .1 + i * .06, ease: EASE }} /></div>
    </div>
  ));
}
