import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from '../db.js';
import { backupNow, listBackups } from '../backup.js';

test('backup writes a readable copy and keeps one file per day', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'almadina-bk-'));
  process.env.BACKUP_DIR = path.join(dir, 'backups');
  try {
    const db = openDb(path.join(dir, 'pos.db'));
    db.prepare("INSERT INTO expenses (date, category, amount, note, user_id) VALUES ('2026-01-01', 'Gas', 950, 'x', 1)").run();
    const file = await backupNow(db);
    await backupNow(db); // same day: overwritten, not duplicated
    assert.equal(listBackups(db).length, 1);
    const copy = new Database(file, { readonly: true });
    assert.equal(copy.prepare('SELECT amount FROM expenses').get().amount, 950);
    assert.ok(copy.prepare('SELECT COUNT(*) n FROM users').get().n >= 4);
    copy.close(); db.close();
  } finally {
    delete process.env.BACKUP_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
