// Live updates through Supabase Realtime (used when the POS runs on Vercel, which cannot keep sockets open).
// The server broadcasts on a secret channel name that only logged-in staff are given; screens listen with the public anon key.
import { realtimeTopic } from './db.js';

/** Legacy keys are JWTs and go in both headers; new keys (sb_secret_…) go in the apikey header only. */
export const supabaseAuthHeaders = key => (key.startsWith('sb_') ? { apikey: key } : { apikey: key, authorization: `Bearer ${key}` });

export const supabaseRealtimeConfigured = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY);

/** What the screens need to listen, or null when live updates run over Socket.IO instead. */
export async function clientRealtimeConfig(db) {
  if (!supabaseRealtimeConfigured()) return null;
  return { kind: 'supabase', url: process.env.SUPABASE_URL.replace(/\/+$/, ''), key: process.env.SUPABASE_ANON_KEY, topic: await realtimeTopic(db) };
}

/**
 * Returns notify(event, payload). Messages sent during one request are combined into a single call.
 * `keepAlive(promise)` lets the platform finish the call after the response is sent (Vercel's waitUntil).
 */
export function supabaseNotifier(db, keepAlive = p => p) {
  const url = process.env.SUPABASE_URL.replace(/\/+$/, '') + '/realtime/v1/api/broadcast';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let topic = null, queue = [], timer = null;
  const flush = async () => {
    timer = null;
    const batch = queue; queue = [];
    topic ||= await realtimeTopic(db);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...supabaseAuthHeaders(key), 'content-type': 'application/json' },
      body: JSON.stringify({ messages: batch.map(([event, payload]) => ({ topic, event, payload: payload ?? {} })) })
    });
    if (!res.ok) console.error('Live update failed:', res.status, (await res.text().catch(() => '')).slice(0, 200));
  };
  return (event, payload) => {
    // Same event twice in a batch ('board', 'kots') only needs sending once.
    if (!payload && queue.some(([e, p]) => e === event && !p)) return;
    queue.push([event, payload]);
    if (!timer) timer = keepAlive(new Promise(r => setImmediate(r)).then(flush).catch(e => console.error('Live update failed:', e.message)));
  };
}
