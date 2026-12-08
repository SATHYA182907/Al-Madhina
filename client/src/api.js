const KEY = 'almadina.session';

export function getSession() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function setSession(s) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY);
}

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(path, { method = 'GET', body } = {}) {
  const s = getSession();
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(s?.token ? { authorization: `Bearer ${s.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError('Cannot reach the POS server. Check the Wi-Fi / server computer.', 0);
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!isJson) throw new ApiError('The POS server is not running at this address. Open the POS from the shop computer\'s address (for example http://192.168.1.20:3000).', res.status);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && s?.token && !path.startsWith('/auth/login')) onUnauthorized();
  if (!res.ok) throw new ApiError(data.error || 'Something went wrong', res.status);
  return data;
}

export const get = p => api(p);
export const post = (p, body = {}) => api(p, { method: 'POST', body });
export const put = (p, body = {}) => api(p, { method: 'PUT', body });
export const patch = (p, body = {}) => api(p, { method: 'PATCH', body });
export const del = p => api(p, { method: 'DELETE' });
