import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { BookRegistry } from '../src/books/registry';

test('new books get the default account and categories', () => {
  const reg = new BookRegistry(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-def-')));
  reg.create({ name: 'Privat', password: null });
  const db = reg.get('privat').db;
  expect(db.prepare('SELECT name FROM accounts').all()).toEqual([{ name: 'Haushalt' }]);
  const top = db.prepare('SELECT name, kind FROM categories WHERE parent_id IS NULL ORDER BY sort_order').all();
  expect(top.map((r: any) => r.name)).toEqual(['Einnahmen', 'Sicherheit und Bildung', 'Investment', 'Hobby und Freizeit', 'Wohnen & Leben', 'Mobilität', 'Sonstiges']);
  expect(db.prepare('SELECT count(*) AS n FROM categories WHERE parent_id IS NOT NULL').get()).toEqual({ n: 23 });
  const kinds = Object.fromEntries((db.prepare('SELECT name, kind FROM categories WHERE parent_id IS NOT NULL').all() as any[]).map((r) => [r.name, r.kind]));
  expect([kinds['Bargeld'], kinds['Darlehn'], kinds['Long-Pos'], kinds['Gehalt'], kinds['Abos']]).toEqual(['transfer', 'transfer', 'saving', 'income', 'expense']);
  expect(db.prepare("SELECT total_cents FROM transactions LIMIT 0").columns().map((c) => c.name)).toEqual(['total_cents']);
});
