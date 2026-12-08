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

export default createApp(db, notify, { serveClient: false });
