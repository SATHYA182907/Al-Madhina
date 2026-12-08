// Shop-local time. Servers (e.g. Vercel) run in UTC, so times are always worked out in the shop's time zone.
export const SHOP_TZ = /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(process.env.SHOP_TZ || '') ? process.env.SHOP_TZ : 'Asia/Kolkata';

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** 'YYYY-MM-DD HH:MM:SS' in shop time. */
export function nowLocal(d = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
export const todayLocal = (d = new Date()) => nowLocal(d).slice(0, 10);

/** SQL expression for "now" in shop time, same text format as nowLocal(). */
export const NOW_SQL = `to_char(now() AT TIME ZONE '${SHOP_TZ}', 'YYYY-MM-DD HH24:MI:SS')`;
