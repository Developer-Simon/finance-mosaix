import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount, listAccounts, updateAccount } from '../src/ledger/accounts';
import { createCategory } from '../src/ledger/categories';
import { guessKind, proposeAccounts, proposeColumns, saveColumnMappings } from '../src/import/mapping';
import { parseWorkbook } from '../src/import';
import type { ParsedSheet } from '../src/import';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-map-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const load = async (name: string) => parseWorkbook(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))));

const cat = (db: ReturnType<typeof freshDb>, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

test('SampleDE: all 23 columns resolve by name', async () => {
  const db = freshDb();
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  const proposals = proposeColumns(db, [s]);
  expect(proposals).toHaveLength(23);
  expect(proposals.every((p) => p.source === 'name')).toBe(true);
  expect(proposals.find((p) => p.label === '/Darlehn')).toMatchObject({ target: { categoryId: cat(db, 'Darlehn') } });
  expect(proposals.find((p) => p.label === '/Geschenke')).toMatchObject({ target: { categoryId: cat(db, 'Geschenke') } });
});

test('SampleEN: Income/Salary and Loan/Transfer are created, Investment/Costs maps by name', async () => {
  const db = freshDb();
  const s = (await load('SampleEN.xlsx')).sheets[0]!;
  const proposals = proposeColumns(db, [s]);
  expect(proposals.find((p) => p.label === 'Income/Salary')).toMatchObject({
    source: 'new', target: { create: { kind: 'income' } },
  });
  expect(proposals.find((p) => p.label === '/Loan/Transfer')).toMatchObject({
    source: 'new', target: { create: { main: 'Sonstiges', sub: 'Loan/Transfer', kind: 'transfer' } },
  });
  expect(proposals.find((p) => p.label === 'Investment/Costs')).toMatchObject({
    source: 'name', target: { categoryId: cat(db, 'Costs') },
  });
});

test('saved label mapping wins over name rules', async () => {
  const db = freshDb();
  const s = (await load('SampleEN.xlsx')).sheets[0]!;
  const gehalt = cat(db, 'Gehalt');
  saveColumnMappings(db, [{ label: 'Income/Salary', categoryId: gehalt }]);
  const proposals = proposeColumns(db, [s]);
  expect(proposals.find((p) => p.label === 'Income/Salary')).toMatchObject({
    source: 'saved', target: { categoryId: gehalt },
  });
});

test('proposeColumns is unique per label across sheets, in first-occurrence order', async () => {
  const db = freshDb();
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  const proposals = proposeColumns(db, [s, s]);
  expect(proposals.map((p) => p.label)).toEqual(s.columns.map((c) => c.label));
  expect(proposals[0]!.letters).toEqual([s.columns[0]!.letter]);
});

test('SampleDE accounts: unknown names are proposed for creation', async () => {
  const db = freshDb();
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  expect(proposeAccounts(db, [s])).toEqual([
    { name: 'Sample Bank', target: { create: { name: 'Sample Bank' } }, source: 'new' },
    { name: 'Sample Broker', target: { create: { name: 'Sample Broker' } }, source: 'new' },
  ]);
});

test('existing account is matched case-insensitively', async () => {
  const db = freshDb();
  const bank = createAccount(db, 'sample bank');
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  const proposals = proposeAccounts(db, [s]);
  expect(proposals[0]).toEqual({ name: 'Sample Bank', target: { accountId: bank.id }, source: 'name' });
});

test('an old account name is proposed with its account', async () => {
  const db = freshDb();
  const bank = createAccount(db, 'Sample Bank');
  updateAccount(db, bank.id, { name: 'Girokonto' });
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  expect(proposeAccounts(db, [s])[0]).toEqual({ name: 'Sample Bank', target: { accountId: bank.id }, source: 'saved' });
});

test('an account with the name wins over an alias', async () => {
  const db = freshDb();
  const bank = createAccount(db, 'Sample Bank');
  const other = createAccount(db, 'Alt');
  db.prepare("INSERT INTO account_aliases (source_name, account_id) VALUES ('Sample Bank', ?)").run(other.id);
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  expect(proposeAccounts(db, [s])[0]).toEqual({ name: 'Sample Bank', target: { accountId: bank.id }, source: 'name' });
});

test('rows without account use the first non-archived account', async () => {
  const db = freshDb();
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  const sheet: ParsedSheet = { ...s, opening: null, rows: [{ ...s.rows[0]!, account: null }] };
  const haushalt = listAccounts(db)[0]!;
  expect(proposeAccounts(db, [sheet])).toEqual([{ name: null, target: { accountId: haushalt.id }, source: 'default' }]);
});

test('an ungrouped column maps to a childless top category of the same name', async () => {
  const db = freshDb();
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  const reisen = createCategory(db, { name: 'Reisen', parentId: null });
  const column = { col: 99, letter: 'ZZ', main: '', sub: 'Reisen', label: '/Reisen' };
  const proposals = proposeColumns(db, [{ ...s, columns: [...s.columns, column] }]);
  expect(proposals.find((p) => p.label === '/Reisen')).toMatchObject({ source: 'name', target: { categoryId: reisen.id } });
});

test('guessKind', () => {
  expect(guessKind('Einnahmen', 'Bargeld')).toBe('transfer');
  expect(guessKind('', 'Sonstiges')).toBe('expense');
  expect(guessKind('Income', 'Salary')).toBe('income');
  expect(guessKind('Investment', 'Anything')).toBe('saving');
});
