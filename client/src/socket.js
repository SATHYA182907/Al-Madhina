import { io } from 'socket.io-client';
import { useEffect, useRef, useState } from 'react';
import { getSession } from './api.js';

let socket = null;
const listeners = new Set();
let online = false;

export function connectSocket() {
  disconnectSocket();
  const s = getSession();
  if (!s?.token) return;
  socket = io({ auth: { token: s.token }, transports: ['websocket', 'polling'] });
  socket.on('connect', () => { online = true; listeners.forEach(l => l()); });
  socket.on('disconnect', () => { online = false; listeners.forEach(l => l()); });
}
export function disconnectSocket() { socket?.disconnect(); socket = null; online = false; }

/** Run `fn` whenever the server sends `event`. Also re-runs after a reconnect so screens catch up. */
export function useLive(events, fn) {
  const ref = useRef(fn);
  ref.current = fn;
  const key = [].concat(events).join('|');
  useEffect(() => {
    if (!socket) return;
    const list = key.split('|');
    const h = (...a) => ref.current(...a);
    list.forEach(e => socket.on(e, h));
    const re = () => ref.current();
    socket.io.on('reconnect', re);
    return () => { list.forEach(e => socket?.off(e, h)); socket?.io.off('reconnect', re); };
  }, [key]);
}

export function useOnline() {
  const [, setN] = useState(0);
  useEffect(() => { const l = () => setN(n => n + 1); listeners.add(l); return () => listeners.delete(l); }, []);
  return online;
}

/** Re-render every `ms` (for timers on table cards and kitchen tickets). */
export function useTick(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
