// Backups: the whole database exported as gzipped JSON (almadina-YYYY-MM-DD.json.gz, one file per shop day).
// Where they are kept:
// - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set: a private Supabase Storage bucket ("pos-backups"), daily via Vercel Cron.
// - Otherwise: a folder (BACKUP_DIR, default data/backups), refreshed every hour while the POS runs.
// `npm run db:restore -- <file>` loads a backup into the database (see restore.js).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { TABLES } from './db.js';
import { nowLocal, todayLocal } from './time.js';
import { supabaseAuthHeaders } from './realtime.js';

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 30);
const NAME = /^almadina-\d{4}-\d{2}-\d{2}\.json\.gz$/;
const BUCKET = 'pos-backups';
// Login sessions and lockouts are not worth keeping.
const SKIP = new Set(['sessions', 'login_failures']);

export async function exportAll(db) {
  const out = { app: 'almadina-pos', version: 1, exported_at: nowLocal(), tables: {} };
  for (const t of TABLES) if (!SKIP.has(t)) out.tables[t] = await db.all(`SELECT * FROM ${t} ORDER BY 1`);
  return out;
}

export const pack = data => zlib.gzipSync(JSON.stringify(data));
export const unpack = buf => JSON.parse((buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8'));

/** Replaces everything in the database with the backup's contents. */
export function importAll(db, data) {
  if (data?.app !== 'almadina-pos' || !data.tables) throw new Error('This is not an Al Madina POS backup file');
  return db.tx(async db => {
    await db.exec(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    for (const t of TABLES) {
      const rows = data.tables[t] || [];
      for (const r of rows) {
        const cols = Object.keys(r);
        await db.run(`INSERT INTO ${t} (${cols.map(c => `"${c.replace(/"/g, '')}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(c => r[c]));
      }
      const hasId = rows.length ? 'id' in rows[0] : (await db.get(`SELECT 1 FROM information_schema.columns WHERE table_name = ? AND column_name = 'id'`, [t]));
      if (hasId) await db.get(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${t}), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
    }
    return Object.fromEntries(TABLES.map(t => [t, (data.tables[t] || []).length]));
  });
}

/* ---------- where backups are kept ---------- */
function supabaseStore() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, ''), key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const h = supabaseAuthHeaders(key);
  const call = async (p, opts = {}) => {
    const res = await fetch(`${url}/storage/v1/${p}`, { ...opts, headers: { ...h, ...opts.headers } });
    if (!res.ok) { const e = new Error(`Supabase Storage: ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300)); e.status = res.status; throw e; }
    return res;
  };
  let bucketReady = false;
  const ensureBucket = async () => {
    if (bucketReady) return;
    try { await call('bucket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) }); }
    catch (e) { if (![400, 409].includes(e.status)) throw e; } // already exists
    bucketReady = true;
  };
  return {
    where: `Supabase Storage → ${BUCKET} (private)`,
    async save(name, buf) {
      await ensureBucket();
      await call(`object/${BUCKET}/${name}`, { method: 'POST', headers: { 'content-type': 'application/gzip', 'x-upsert': 'true' }, body: buf });
    },
    async list() {
      await ensureBucket();
      const rows = await (await call(`object/list/${BUCKET}`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefix: '', limit: 1000, sortBy: { column: 'name', order: 'desc' } }) })).json();
      return rows.filter(r => NAME.test(r.name)).map(r => ({ name: r.name, size: r.metadata?.size || 0, saved_at: r.updated_at || r.created_at }));
    },
    async remove(names) {
      if (names.length) await call(`object/${BUCKET}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: names }) });
    }
  };
}

function folderStore() {
  const dir = path.resolve(process.env.BACKUP_DIR || path.join(process.env.DATA_DIR || 'data', 'backups'));
  return {
    where: dir,
    async save(name, buf) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name + '.part'), buf);
      fs.renameSync(path.join(dir, name + '.part'), path.join(dir, name));
    },
    async list() {
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir).filter(n => NAME.test(n))
        .map(name => { const s = fs.statSync(path.join(dir, name)); return { name, size: s.size, saved_at: s.mtime.toISOString() }; });
    },
    async remove(names) { for (const n of names) fs.rmSync(path.join(dir, n), { force: true }); }
  };
}

let store, storeKey;
export function backupStore() {
  const key = [process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.BACKUP_DIR, process.env.DATA_DIR, process.env.VERCEL].join('|');
  if (key !== storeKey) { storeKey = key; store = supabaseStore() || (process.env.VERCEL ? null : folderStore()); }
  return store;
}

export async function listBackups() {
  const s = backupStore();
  if (!s) return { where: null, files: [] };
  const files = (await s.list()).sort((a, b) => b.name.localeCompare(a.name));
  return { where: s.where, files };
}

export async function backupNow(db) {
  const s = backupStore();
  if (!s) throw new Error('Backups need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to be set.');
  const name = `almadina-${todayLocal()}.json.gz`;
  await s.save(name, pack(await exportAll(db)));
  const files = (await s.list()).sort((a, b) => b.name.localeCompare(a.name));
  await s.remove(files.slice(KEEP).map(f => f.name));
  return name;
}

/** Long-running server only: back up now, then every hour. Failures are logged, never fatal. */
export function scheduleBackups(db, everyMs = 60 * 60 * 1000) {
  const run = () => backupNow(db).then(f => console.log(`  Backup saved: ${f} (${backupStore().where})`)).catch(e => console.error('  Backup failed:', e.message));
  run();
  const t = setInterval(run, everyMs);
  t.unref();
  return t;
}
