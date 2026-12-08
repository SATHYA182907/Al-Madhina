import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { openDb } from '../db.js';
import { backupNow, exportAll, importAll, listBackups, pack, unpack } from '../backup.js';

test('backup to a folder, one file per day', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'almadina-bk-'));
  process.env.BACKUP_DIR = dir;
  const db = await freshDb();
  try {
    await backupNow(db); await backupNow(db);
    const { files } = await listBackups();
    assert.equal(files.length, 1);
    const data = unpack(fs.readFileSync(path.join(dir, files[0].name)));
    assert.equal(data.tables.users.length, 4);
    assert.equal(data.tables.sessions, undefined, 'logins are not backed up');
  } finally { delete process.env.BACKUP_DIR; await db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('restore replaces the data and new rows continue after the restored ids', async () => {
  const a = await openDb({ url: '', dir: ':memory:' }), b = await freshDb();
  try {
    await a.run("INSERT INTO expenses (date, category, amount, note, user_id) VALUES ('2026-01-01', 'Gas', 950, 'x', 1)");
    await a.run("UPDATE items SET price = 999 WHERE id = 1");
    const data = unpack(pack(await exportAll(a)));
    await b.run("INSERT INTO expenses (date, category, amount, note, user_id) VALUES ('2026-02-02', 'Other', 1, 'y', 1)");
    const counts = await importAll(b, data);
    assert.equal(counts.items, data.tables.items.length);
    assert.equal((await b.get('SELECT price FROM items WHERE id = 1')).price, 999);
    assert.deepEqual((await b.all('SELECT amount FROM expenses')).map(r => r.amount), [950]);
    const { id } = await b.get("INSERT INTO items (category_id, name, price) VALUES (1, 'New', 10) RETURNING id");
    assert.equal(id, data.tables.items.length + 1);
  } finally { await a.close(); await b.close(); }
});
