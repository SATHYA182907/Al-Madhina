import { useCallback, useEffect, useState } from 'react';
import { get } from './api.js';
import { useLive } from './socket.js';

/** Load `path`, reload when any of `events` arrives. Returns [data, reload, error]. */
export function useData(path, events = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    if (!path) return Promise.resolve();
    return get(path).then(d => { setData(d); setError(null); }).catch(e => setError(e));
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useLive(events, () => { load(); });
  return [data, load, error, setData];
}

let settingsCache = null;
export function useSettings() {
  const [s, setS] = useState(settingsCache);
  useEffect(() => { get('/settings').then(d => { settingsCache = d; setS(d); }).catch(() => {}); }, []);
  return s;
}
export function setSettingsCache(s) { settingsCache = s; }
