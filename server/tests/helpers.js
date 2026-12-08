// Test databases: embedded Postgres in memory by default.
// Set TEST_DATABASE_URL to run the same tests against a real Postgres server (it is wiped before each test).
import pg from 'pg';
import { openDb } from '../db.js';

export async function freshDb() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openDb({ url: '', dir: ':memory:' });
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await c.end();
  return openDb({ url });
}
