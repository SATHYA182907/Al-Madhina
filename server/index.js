// Long-running server: one computer in the shop (or any VPS). Live updates over Socket.IO,
// or over Supabase Realtime when SUPABASE_URL / keys are set.
import http from 'node:http';
import os from 'node:os';
import { Server } from 'socket.io';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { userFromToken } from './auth.js';
import { scheduleBackups } from './backup.js';
import { supabaseNotifier, supabaseRealtimeConfigured } from './realtime.js';

const PORT = Number(process.env.PORT) || 3000;
let db;
try { db = await openDb(); } catch (e) {
  console.error(`\n  Could not open the database: ${e.message}\n`);
  process.exit(1);
}

let io;
const sockets = (event, payload) => io?.to('staff').emit(event, payload);
const notify = supabaseRealtimeConfigured() ? supabaseNotifier(db) : sockets;
const app = createApp(db, notify);
const server = http.createServer(app);
io = new Server(server);

io.use(async (socket, next) => {
  const user = await userFromToken(db, socket.handshake.auth?.token).catch(() => null);
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});
io.on('connection', socket => socket.join('staff'));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Al Madina POS is running (${db.kind === 'postgres' ? 'database: Postgres / Supabase' : 'database: on this computer'})`);
  console.log(`  This computer:  http://localhost:${PORT}`);
  for (const nets of Object.values(os.networkInterfaces()))
    for (const n of nets || []) if (n.family === 'IPv4' && !n.internal) console.log(`  Phones / other devices on the same Wi-Fi:  http://${n.address}:${PORT}`);
  console.log('');
  if (process.env.AUTO_BACKUP !== '0') scheduleBackups(db);
});

const shutdown = async () => { server.close(); await db.close().catch(() => {}); process.exit(0); };
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is already in use: the POS is probably already running on this computer.\n  Open http://localhost:${PORT} in the browser.\n`);
  else console.error(e);
  process.exit(e.code === 'EADDRINUSE' ? 2 : 1);
});
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
