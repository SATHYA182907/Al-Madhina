// Automatic backups of the POS database.
// A copy of the database is saved as BACKUP_DIR/almadina-YYYY-MM-DD.db and refreshed every hour while the POS runs,
// so each day's file holds that day's latest state. Old copies are removed after BACKUP_KEEP days (default 30).
// Point BACKUP_DIR at a Google Drive / OneDrive folder to get an off-site copy for free.
import fs from 'node:fs';
import path from 'node:path';
import { localDate } from './reports.js';

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 30);
const NAME = /^almadina-\d{4}-\d{2}-\d{2}\.db$/;

export function backupDir(db) {
  if (process.env.BACKUP_DIR) return path.resolve(process.env.BACKUP_DIR);
  const base = db.name && db.name !== ':memory:' ? path.dirname(path.resolve(db.name)) : path.resolve('data');
  return path.join(base, 'backups');
}

/** Writes a consistent copy of the live database to `file` (safe while the POS is in use). */
export async function copyDb(db, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.part';
  await db.backup(tmp);
  fs.renameSync(tmp, file);
  return file;
}

export async function backupNow(db) {
  const dir = backupDir(db);
  const file = await copyDb(db, path.join(dir, `almadina-${localDate(new Date())}.db`));
  for (const f of listBackups(db).slice(KEEP)) fs.rmSync(path.join(dir, f.name), { force: true });
  return file;
}

export function listBackups(db) {
  const dir = backupDir(db);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => NAME.test(n))
    .map(name => { const s = fs.statSync(path.join(dir, name)); return { name, size: s.size, saved_at: s.mtime.toISOString() }; })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Backs up now, then every hour. Failures are logged, never fatal. */
export function scheduleBackups(db, everyMs = 60 * 60 * 1000) {
  const run = () => backupNow(db).then(f => console.log(`  Backup saved: ${f}`)).catch(e => console.error('  Backup failed:', e.message));
  run();
  const t = setInterval(run, everyMs);
  t.unref();
  return t;
}
