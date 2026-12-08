// Vercel serverless entry point: every /api/* request is handled here (see vercel.json).
// Database: Supabase Postgres (DATABASE_URL). Live updates: Supabase Realtime.
import { waitUntil } from '@vercel/functions';
import { lazyDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { supabaseNotifier, supabaseRealtimeConfigured } from '../server/realtime.js';

const db = lazyDb();
const notify = supabaseRealtimeConfigured()
  ? supabaseNotifier(db, p => { waitUntil(p); return p; })
  : () => {};
const app = createApp(db, notify, { serveClient: false });

export default function handler(req, res) {
  // The rewrite in vercel.json may hand us "/api?path=orders/12"; turn it back into "/api/orders/12".
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api' || u.pathname === '/api/') {
    const p = u.searchParams.get('path');
    u.searchParams.delete('path');
    if (p) req.url = '/api/' + p.replace(/^\/+/, '') + (u.searchParams.size ? '?' + u.searchParams : '');
  } else if (u.searchParams.has('path') && u.pathname.startsWith('/api/')) {
    u.searchParams.delete('path');
    req.url = u.pathname + (u.searchParams.size ? '?' + u.searchParams : '');
  }
  return app(req, res);
}
