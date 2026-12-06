const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** ₹1,23,456 (Indian grouping). */
export const rs = n => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return '₹' + (Number.isInteger(v) ? inr : inr2).format(v);
};
export const rs2 = n => inr2.format(Number(n) || 0);

/** SQLite "YYYY-MM-DD HH:MM:SS" (server local time) -> Date */
export const parseDt = s => (s ? new Date(s.replace(' ', 'T')) : null);

export function minutesSince(s, now = Date.now()) {
  const d = parseDt(s);
  return d ? Math.max(0, Math.floor((now - d.getTime()) / 60000)) : 0;
}
export function since(s, now) {
  const m = minutesSince(s, now);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
export function clock(s) {
  const d = typeof s === 'string' ? parseDt(s) : s;
  return d ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
}
export function fmtDate(s, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const d = typeof s === 'string' ? new Date(s.length === 10 ? s + 'T12:00:00' : s.replace(' ', 'T')) : s;
  return d ? d.toLocaleDateString('en-IN', opts) : '';
}
export function today(offsetDays = 0) {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const billNo = n => (n ? `#${String(n).padStart(4, '0')}` : '—');
export const tableLabel = (o) => !o?.table_name && !o?.table ? 'Quick bill' : `${o.table_name || o.table?.name}${o.sub_label && o.sub_label !== 'A' ? '-' + o.sub_label : ''}`;
export const initials = name => (name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

export function downloadCsv(filename, rows, columns) {
  const esc = v => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [columns.map(c => esc(c.label)).join(','), ...rows.map(r => columns.map(c => esc(c.csv ? c.csv(r) : r[c.key])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
