// Loads a backup (.json.gz from Settings → Backups, Supabase Storage or data/backups) into the database.
// EVERYTHING currently in the database is replaced.
// Usage:  npm run db:restore -- path/to/almadina-2026-12-08.json.gz
// Uses DATABASE_URL (Supabase) when set, otherwise the database on this computer. Stop the POS first.
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { openDb } from './db.js';
import { importAll, unpack } from './backup.js';

const file = process.argv.slice(2).find(a => !a.startsWith('-'));
if (!file || !fs.existsSync(file)) { console.error('Usage: npm run db:restore -- <backup file>'); process.exit(1); }
const data = unpack(fs.readFileSync(file));
const target = process.env.DATABASE_URL ? 'the Postgres/Supabase database in DATABASE_URL' : 'the database on this computer';
if (!process.argv.includes('--yes')) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ok = (await rl.question(`Replace everything in ${target} with the backup from ${data.exported_at}? Type YES to continue: `)).trim() === 'YES';
  rl.close();
  if (!ok) { console.log('Cancelled.'); process.exit(0); }
}
const db = await openDb();
const counts = await importAll(db, data);
await db.close();
console.log('Restored:', Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', '));
