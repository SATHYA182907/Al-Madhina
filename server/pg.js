// Database connection.
// - DATABASE_URL set (Supabase, or any Postgres): uses that server.
// - Not set: uses an embedded Postgres (PGlite) stored in DATA_DIR, so the POS can still run on one computer with no setup.
// Queries use `?` (positional, array) or `@name` (object) placeholders; they are turned into Postgres `$1..$n`.
import path from 'node:path';
import fs from 'node:fs';
import pg from 'pg';

// COUNT/SUM return bigint/numeric; the POS deals in small numbers, so read them as plain JS numbers.
pg.types.setTypeParser(20, v => Number(v));
pg.types.setTypeParser(1700, v => Number(v));

/** Turns `?` / `@name` placeholders into `$n`, leaving string literals and `::` casts alone. */
export function toPg(sql, params) {
  const named = params && !Array.isArray(params) && typeof params === 'object';
  const values = [];
  const index = new Map();
  let out = '', i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") { // copy a quoted literal as-is
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      out += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === '?' && !named) { values.push(params[values.length]); out += '$' + values.length; i++; continue; }
    if (ch === '@' && named && /[A-Za-z_]/.test(sql[i + 1] || '')) {
      let j = i + 1;
      while (j < sql.length && /\w/.test(sql[j])) j++;
      const name = sql.slice(i + 1, j);
      if (!(name in params)) throw new Error(`Missing SQL parameter @${name}`);
      if (!index.has(name)) { values.push(params[name]); index.set(name, values.length); }
      out += '$' + index.get(name); i = j; continue;
    }
    out += ch; i++;
  }
  return { text: out, values: named ? values : (params || []).map(v => v) };
}

const clean = v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

function wrap(query, execRaw, tx, kind, inTx = false) {
  const q = async (sql, params) => {
    const { text, values } = toPg(sql, params);
    return query(text, values.map(clean));
  };
  const db = {
    kind, inTx,
    all: async (sql, params) => (await q(sql, params)).rows,
    get: async (sql, params) => (await q(sql, params)).rows[0],
    run: async (sql, params) => { const r = await q(sql, params); return { changes: r.rowCount ?? r.affectedRows ?? 0, rows: r.rows }; },
    exec: sql => execRaw(sql),
    /** Runs `fn(db)` in a transaction. Nested calls join the outer transaction. */
    tx: fn => (inTx ? fn(db) : tx(fn))
  };
  return db;
}

async function connectPostgres(url) {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /sslmode=disable/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    max: process.env.VERCEL ? 1 : 8,
    idleTimeoutMillis: 10_000,
    // Supabase requires TLS; its certificate is not in Node's default list, so verify only that the link is encrypted.
    ssl: local ? false : { rejectUnauthorized: false }
  });
  pool.on('error', e => console.error('Database connection error:', e.message));
  const mk = (client, inTx) => {
    // One connection runs one query at a time: queue them (Promise.all inside a transaction is fine).
    let chain = Promise.resolve();
    const one = f => { const r = chain.then(f, f); chain = r.catch(() => {}); return r; };
    return wrap(
    (text, values) => (inTx ? one(() => client.query(text, values)) : client.query(text, values)),
    sql => (inTx ? one(() => client.query(sql)) : client.query(sql)),
    async fn => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn(mk(c, true));
        await c.query('COMMIT');
        return r;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    'postgres', inTx);
  };
  const db = mk(pool, false);
  db.close = () => pool.end();
  return db;
}

async function connectPglite(dir) {
  // Imported by a computed name so serverless bundles (Vercel) do not include it.
  const mod = '@electric-sql/pglite';
  const { PGlite } = await import(mod);
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir || undefined, { parsers: { 20: v => Number(v), 1700: v => Number(v) } });
  await lite.waitReady;
  const mk = (h, inTx) => wrap(
    (text, values) => h.query(text, values),
    sql => h.exec(sql),
    fn => lite.transaction(t => fn(mk(t, true))),
    'pglite', inTx);
  const db = mk(lite, false);
  db.close = () => lite.close();
  return db;
}

/**
 * Opens the database. `file` may be ':memory:' (tests) or a folder for the embedded database.
 */
export async function openConnection({ url = process.env.DATABASE_URL, dir } = {}) {
  if (url) return connectPostgres(url);
  if (process.env.VERCEL) throw new Error('DATABASE_URL is not set. Add your Supabase connection string in the Vercel project settings.');
  return connectPglite(dir === ':memory:' ? null : dir || path.join(process.env.DATA_DIR || path.resolve('data'), 'pgdata'));
}
