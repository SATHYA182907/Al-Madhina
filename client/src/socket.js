// Live updates from the server.
// - Hosted (Vercel + Supabase): Supabase Realtime broadcast on the channel the server gives at login.
// - One shop computer: Socket.IO.
// If the live link is down, screens refresh themselves every 15 seconds until it is back.
import { useEffect, useRef, useState } from 'react';
import { get, getSession, setSession } from './api.js';

const handlers = new Map();            // event -> Set of callbacks
const statusListeners = new Set();
let online = false, everOnline = false;
let conn = null;                       // { close() }
let gen = 0;                           // ignores late callbacks from an old connection
let poll = null;

const emit = (event, payload) => handlers.get(event)?.forEach(h => h(payload));
const CATCH_UP = ['board', 'kots', 'menu', 'order'];
const catchUp = () => CATCH_UP.forEach(e => emit(e));

function setOnline(v) {
  if (v === online) return;
  const wasDown = everOnline && !online;
  online = v;
  if (v) { everOnline = true; if (wasDown) catchUp(); }
  statusListeners.forEach(l => l());
}

export async function connectSocket() {
  disconnectSocket();
  const my = ++gen;
  let s = getSession();
  if (!s?.token) return;
  if (s.realtime === undefined) { // session from an older version: ask the server how to listen
    try { const me = await get('/auth/me'); s = { ...s, realtime: me.realtime ?? null }; setSession(s); } catch { /* offline: use the default */ }
    if (my !== gen) return;
  }
  poll = setInterval(() => { if (!online) catchUp(); }, 15000);
  if (s.realtime?.kind === 'supabase') {
    const { RealtimeClient } = await import('@supabase/realtime-js');
    if (my !== gen) return;
    const client = new RealtimeClient(s.realtime.url.replace(/^http/, 'ws') + '/realtime/v1', { params: { apikey: s.realtime.key } });
    const ch = client.channel(s.realtime.topic, { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: '*' }, m => { if (my === gen) emit(m.event, m.payload && Object.keys(m.payload).length ? m.payload : undefined); });
    ch.subscribe(status => { if (my === gen) setOnline(status === 'SUBSCRIBED'); });
    conn = { close: () => { client.removeAllChannels(); client.disconnect(); } };
  } else {
    const { io } = await import('socket.io-client');
    if (my !== gen) return;
    const socket = io({ auth: { token: s.token }, transports: ['websocket', 'polling'] });
    socket.on('connect', () => my === gen && setOnline(true));
    socket.on('disconnect', () => my === gen && setOnline(false));
    socket.onAny((event, payload) => my === gen && emit(event, payload));
    conn = { close: () => socket.disconnect() };
  }
}

export function disconnectSocket() {
  gen++;
  conn?.close(); conn = null;
  clearInterval(poll); poll = null;
  everOnline = false;
  setOnline(false);
}

/** Run `fn` whenever the server sends `event`. Also runs after a reconnect so screens catch up. */
export function useLive(events, fn) {
  const ref = useRef(fn);
  ref.current = fn;
  const key = [].concat(events).join('|');
  useEffect(() => {
    const list = key.split('|');
    const h = p => ref.current(p);
    list.forEach(e => { if (!handlers.has(e)) handlers.set(e, new Set()); handlers.get(e).add(h); });
    return () => list.forEach(e => handlers.get(e)?.delete(h));
  }, [key]);
}

export function useOnline() {
  const [, setN] = useState(0);
  useEffect(() => { const l = () => setN(n => n + 1); statusListeners.add(l); return () => statusListeners.delete(l); }, []);
  return online;
}

/** Re-render every `ms` (for timers on table cards and kitchen tickets). */
export function useTick(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
