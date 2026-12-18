import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { backupFile } from '../src/books/backup';

test('copies the file and keeps the newest 10 per book', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-bak-'));
  const file = path.join(dir, 'privat.mosaix');
  fs.writeFileSync(file, 'inhalt');
  const backups = path.join(dir, 'backups', 'privat');
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, 'andere-20260101-000000-000.mosaix'), 'x');
  let last = '';
  for (let i = 0; i < 12; i++) {
    last = backupFile(file, backups, { now: new Date(Date.UTC(2026, 11, 18, 10, 0, i)) });
  }
  expect(path.basename(last)).toBe('privat-20261218-100011-000.mosaix');
  expect(fs.readFileSync(last, 'utf8')).toBe('inhalt');
  const mine = fs.readdirSync(backups).filter((n) => n.startsWith('privat-')).sort();
  expect(mine).toHaveLength(10);
  expect(mine[0]).toBe('privat-20261218-100002-000.mosaix');
  expect(fs.existsSync(path.join(backups, 'andere-20260101-000000-000.mosaix'))).toBe(true);
});

test('creates the backup directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-bak-'));
  const file = path.join(dir, 'a.mosaix');
  fs.writeFileSync(file, 'x');
  expect(fs.existsSync(backupFile(file, path.join(dir, 'neu', 'a')))).toBe(true);
});
