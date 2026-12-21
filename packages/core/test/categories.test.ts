import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { CategoryInUseError, DuplicateNameError, InvalidCategoryError, InvalidNameError, NotFoundError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import {
  createCategory, deleteCategory, listCategories, mergeCategory, updateCategory,
} from '../src/ledger/categories';
import { createSuggestionRule, listSuggestionRules } from '../src/suggestions/rules';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-cat-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

test('lists the default tree in order', () => {
  const db = freshDb();
  const tree = listCategories(db);
  expect(tree[0]).toMatchObject({ name: 'Einnahmen', kind: 'income', parentId: null });
  expect(tree[0]!.children.map((c) => c.name)).toEqual(['Gehalt', 'Einnahmen', 'Bargeld']);
});

test('creates children with the parent kind and refuses a third level', () => {
  const db = freshDb();
  const inv = listCategories(db).find((c) => c.name === 'Investment')!;
  const etf = createCategory(db, { name: ' ETF ', parentId: inv.id });
  expect(etf).toMatchObject({ name: 'ETF', kind: 'saving', parentId: inv.id, sortOrder: 3 });
  expect(() => createCategory(db, { name: 'Zu tief', parentId: etf.id })).toThrow(InvalidCategoryError);
  expect(() => createCategory(db, { name: 'etf', parentId: inv.id })).toThrow(DuplicateNameError);
  expect(createCategory(db, { name: 'Haustier', parentId: null, kind: 'expense' }).sortOrder).toBe(7);
});

test('merges a used category into another and deletes only unused ones', () => {
  const db = freshDb();
  const id = (name: string) => (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;
  db.prepare("INSERT INTO transactions (date, account_id, text) VALUES ('2026-06-01', 1, 'Netflix')").run();
  db.prepare('INSERT INTO transaction_lines (transaction_id, category_id, amount_cents) VALUES (1, ?, -1299)').run(id('Abos'));
  db.prepare("INSERT INTO category_mappings (source_label, category_id) VALUES ('Hobby und Freizeit/Abos', ?)").run(id('Abos'));
  expect(() => deleteCategory(db, id('Abos'))).toThrow(CategoryInUseError);
  const top = (name: string) => listCategories(db).find((c) => c.name === name)!.id;
  expect(() => deleteCategory(db, top('Mobilität'))).toThrow(CategoryInUseError);
  expect(() => mergeCategory(db, top('Mobilität'), id('Hobby'))).toThrow(InvalidCategoryError);
  mergeCategory(db, id('Abos'), id('Hobby'));
  expect(db.prepare('SELECT category_id FROM transaction_lines').get()).toEqual({ category_id: id('Hobby') });
  expect(db.prepare('SELECT category_id FROM category_mappings').get()).toEqual({ category_id: id('Hobby') });
  expect(db.prepare("SELECT count(*) AS n FROM categories WHERE name = 'Abos'").get()).toEqual({ n: 0 });
  deleteCategory(db, id('ÖPNV/Taxi'));
  expect(listCategories(db).find((c) => c.name === 'Mobilität')!.children.map((c) => c.name)).toEqual(['KFZ Betrieb', 'KFZ Laden']);
});

test('changes the kind of one category only', () => {
  const db = freshDb();
  const sonst = listCategories(db).find((c) => c.name === 'Sonstiges')!;
  expect(updateCategory(db, sonst.id, { kind: 'transfer' }).kind).toBe('transfer');
  expect(listCategories(db).find((c) => c.name === 'Sonstiges')!.children.map((c) => c.kind)).toEqual(['expense', 'transfer', 'expense']);
});

test('rejects empty and overlong category names', () => {
  const db = freshDb();
  expect(() => createCategory(db, { name: '  ', parentId: null, kind: 'expense' })).toThrow(InvalidNameError);
  expect(() => createCategory(db, { name: 'x'.repeat(61), parentId: null, kind: 'expense' })).toThrow(InvalidNameError);
});

test('a main category without a stated kind becomes an expense', () => {
  const db = freshDb();
  expect(createCategory(db, { name: 'Haustier', parentId: null })).toMatchObject({ kind: 'expense', parentId: null });
});

test('merging a category moves its rules', () => {
  const db = freshDb();
  const old = createCategory(db, { name: 'Alt Vorschlag', parentId: null, kind: 'expense' });
  const target = createCategory(db, { name: 'Neu Vorschlag', parentId: null, kind: 'expense' });
  createSuggestionRule(db, { kind: 'contains', pattern: 'Rewe', text: null, categoryId: old.id });
  mergeCategory(db, old.id, target.id);
  expect(listSuggestionRules(db).rules.map((r) => r.categoryId)).toEqual([target.id]);
});

test('deleting a category clears it in rules and removes rules without a text', () => {
  const db = freshDb();
  const gone = createCategory(db, { name: 'Weg Vorschlag', parentId: null, kind: 'expense' });
  createSuggestionRule(db, { kind: 'contains', pattern: 'Rewe', text: null, categoryId: gone.id });
  createSuggestionRule(db, { kind: 'contains', pattern: 'Edeka', text: 'Einkauf', categoryId: gone.id });
  deleteCategory(db, gone.id);
  expect(listSuggestionRules(db).rules).toEqual([
    { id: expect.any(Number), kind: 'contains', pattern: 'Edeka', text: 'Einkauf', categoryId: null },
  ]);
});
