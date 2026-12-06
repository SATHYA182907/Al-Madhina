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

export function userFromToken(db, token) {
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1`).get(token) || null;
}

// Simple lockout: 5 wrong PINs for a user locks that user for 60 seconds.
const failures = new Map();

export function login(db, userId, pin) {
  const f = failures.get(userId);
  if (f && f.count >= 5 && Date.now() - f.at < 60_000) return { error: 'Too many wrong PINs. Try again in a minute.', status: 429 };
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(userId);
  if (!user || !verifyPin(pin, user.pin_hash)) {
    const n = f && Date.now() - f.at < 60_000 ? f.count + 1 : 1;
    failures.set(userId, { count: n, at: Date.now() });
    return { error: 'Wrong PIN', status: 401 };
  }
  failures.delete(userId);
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);
  return { token, user: { id: user.id, name: user.name, role: user.role } };
}

export function authMiddleware(db) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    req.user = userFromToken(db, token);
    req.token = token;
    if (!req.user) return res.status(401).json({ error: 'Please log in' });
    next();
  };
}

export function requirePerm(perm) {
  return (req, res, next) => (can(req.user, perm) ? next() : res.status(403).json({ error: 'Not allowed for your role' }));
}
