import { useCallback, useEffect, useRef, useState } from 'react';
import { get } from './api.js';
import { useLive } from './socket.js';

/**
 * Loads `path` and reloads it on the given live events.
 * Returns [data, reload, error, setData, dataPath]: `data` may still be the previous path's
 * while the new one loads (no flicker when typing a search); compare `dataPath` when that matters.
 * Answers that arrive after a newer request was made are ignored.
 */
export function useData(path, events = []) {
  const [state, setState] = useState({ data: null, path: null });
  const [error, setError] = useState(null);
  const latest = useRef(path);
  latest.current = path;
  const load = useCallback(() => {
    if (!path) return Promise.resolve();
    return get(path).then(d => { if (latest.current === path) { setState({ data: d, path }); setError(null); } })
      .catch(e => { if (latest.current === path) setError(e); });
  }, [path]);
  useEffect(() => { load(); }, [load]);
  useLive(events, () => { load(); });
  const setData = useCallback(v => setState(s => ({ ...s, data: typeof v === 'function' ? v(s.data) : v })), []);
  return [state.data, load, error, setData, state.path];
}

let settingsCache = null;
export function useSettings() {
  const [s, setS] = useState(settingsCache);
  useEffect(() => { get('/settings').then(d => { settingsCache = d; setS(d); }).catch(() => {}); }, []);
  return s;
}
export function setSettingsCache(s) { settingsCache = s; }
