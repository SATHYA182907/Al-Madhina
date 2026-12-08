import crypto from 'node:crypto';

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPin(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(pin), salt, 32);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}

export const ROLES = {
  admin: ['tables', 'order', 'settle', 'void', 'kitchen', 'orders', 'dashboard', 'reports', 'menu', 'settings', 'staff', 'expenses'],
  manager: ['tables', 'order', 'settle', 'void', 'kitchen', 'orders', 'dashboard', 'reports', 'menu', 'expenses'],
  cashier: ['tables', 'order', 'settle', 'kitchen', 'orders', 'expenses'],
  waiter: ['tables', 'order'],
  kitchen: ['kitchen']
};

export function can(user, perm) {
  return !!user && (ROLES[user.role] || []).includes(perm);
}

export async function userFromToken(db, token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  return (await db.get(`SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1`, [token])) || null;
}

// Wrong-PIN lockout, stored in the database so it holds across servers.
// After 5 wrong PINs the user is locked for 1 minute; every further 5 doubles the wait (up to 24 hours).
// A correct PIN clears it.
const lockMs = count => (count < 5 ? 0 : Math.min(60_000 * 2 ** (Math.floor(count / 5) - 1), 24 * 3600_000));
const waitText = ms => (ms >= 3600_000 ? `${Math.ceil(ms / 3600_000)} hour(s)` : ms >= 60_000 ? `${Math.ceil(ms / 60_000)} minute(s)` : 'a minute');

export async function login(db, userId, pin) {
  if (!Number.isInteger(userId)) return { error: 'Choose your name', status: 400 };
  const user = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [userId]);
  if (!user) return { error: 'Wrong PIN', status: 401 };
  const f = await db.get('SELECT count, at FROM login_failures WHERE user_id = ?', [userId]);
  const wait = f ? f.at + lockMs(f.count) - Date.now() : 0;
  if (wait > 0) return { error: `Too many wrong PINs. Try again in ${waitText(wait)}.`, status: 429 };
  if (!verifyPin(pin, user.pin_hash)) {
    await db.run(`INSERT INTO login_failures (user_id, count, at) VALUES (?, 1, ?)
      ON CONFLICT (user_id) DO UPDATE SET count = login_failures.count + 1, at = excluded.at`, [userId, Date.now()]);
    return { error: 'Wrong PIN', status: 401 };
  }
  await db.run('DELETE FROM login_failures WHERE user_id = ?', [userId]);
  const token = crypto.randomBytes(24).toString('hex');
  await db.run('INSERT INTO sessions (token, user_id) VALUES (?, ?)', [token, user.id]);
  return { token, user: { id: user.id, name: user.name, role: user.role } };
}

export function authMiddleware(db) {
  return async (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    req.user = await userFromToken(db, token);
    req.token = token;
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    next();
  };
}

export function requirePerm(perm) {
  return (req, res, next) => (can(req.user, perm) ? next() : res.status(403).json({ error: 'Not allowed for your role' }));
}
