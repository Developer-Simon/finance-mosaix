import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createBankAccount } from '../src/balances/bankAccounts';
import { parseWorkbook } from '../src/import';
import type { ParsedSheet } from '../src/import';
import { reconcileBalances } from '../src/import/balanceReconcile';
import type { BankTarget } from '../src/import/balanceReconcile';

const MONTH = '2026-06';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-bal-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const loadSample = async (): Promise<ParsedSheet> => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
  return (await parseWorkbook(bytes)).sheets[0]!;
};

/** Setzt einen Stand direkt per SQL. amount null = in der App geleert, excel null = Handwert ohne Excel-Zustand. */
const setState = (
  db: Db, bankAccountId: number, amount: number | null, excel: number | null, expression: string | null = null,
): void => {
  db.prepare(
    `INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(bankAccountId, MONTH, amount, expression, excel === null ? 'manual' : 'excel', excel, expression);
};

const balanceOf = (name: string, cents: number) => ({ name, sheetRow: 1, cents, expression: null });

test('unchanged re-import reports only unchanged balances', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const bankAccounts: Record<string, BankTarget> = {};
  for (const balance of sheet.balances!) {
    const id = createBankAccount(db, { name: `Bank ${balance.name}` }).id;
    bankAccounts[balance.name] = { bankAccountId: id };
    setState(db, id, balance.cents, balance.cents, balance.expression);
  }

  const rows = reconcileBalances(db, sheet, MONTH, bankAccounts);

  expect(rows).toHaveLength(4);
  expect(rows.map((r) => r.status)).toEqual(['unchanged', 'unchanged', 'unchanged', 'unchanged']);
  expect(rows.every((r) => r.defaultAction === 'take_excel' && r.allowed.join() === 'take_excel')).toBe(true);
  expect(rows.map((r) => r.key)).toEqual([
    `balance:${MONTH}#account 01`, `balance:${MONTH}#account 02`,
    `balance:${MONTH}#account 03`, `balance:${MONTH}#account 04`,
  ]);
});

test('three-way statuses for balances', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const id = (name: string): number => createBankAccount(db, { name: `Bank ${name}` }).id;

  // Stand je Fall: [Excel-Name, Bankkonto-Id, App-Betrag, Excel-Zustand, Excel-Wert im Blatt]
  const cases: [string, number, number | null, number | null, number | null][] = [
    ['Neu', id('Neu'), null, null, 100],                  // ohne Zeile → new
    ['Gleich', id('Gleich'), 100, 100, 100],              // A = E = B → unchanged
    ['Excel', id('Excel'), 100, 100, 200],                // A = B ≠ E → excel_changed
    ['App', id('App'), 300, 100, 100],                    // E = B ≠ A → app_changed
    ['Konflikt', id('Konflikt'), 300, 100, 200],          // alle verschieden → conflict
    ['Handwert', id('Handwert'), 100, null, 100],         // Handwert, gleich → unchanged
    ['Handwert2', id('Handwert2'), 100, null, 200],       // Handwert, verschieden → conflict
    ['Geleert', id('Geleert'), null, 100, 100],           // in der App geleert → app_changed
  ];
  // „Neu“ (erster Fall) bekommt keine Zeile.
  for (const [, bankAccountId, amount, excel] of cases.slice(1)) setState(db, bankAccountId, amount, excel);
  const missingId = id('Weg');
  setState(db, missingId, 50, 50);                       // Excel-Zustand, nicht im Blatt → missing_in_excel
  const createTarget: BankTarget = { create: { name: 'Ganz neu', account: null } };

  const bankAccounts: Record<string, BankTarget> = {
    ...Object.fromEntries(cases.map(([name, bankAccountId]) => [name, { bankAccountId }])),
    'Ganz neu': createTarget,
  };
  const names = [...cases.map(([name, , , , excel]) => balanceOf(name, excel!)), balanceOf('Ganz neu', 70)];
  const rows = reconcileBalances(db, { ...sheet, balances: names }, MONTH, bankAccounts);

  const byKey = new Map(rows.map((r) => [r.key, r]));
  const k = (name: string) => `balance:${MONTH}#${name.toLowerCase()}`;

  expect(byKey.get(k('Neu'))).toMatchObject({ status: 'new', defaultAction: 'add', allowed: ['add', 'skip'] });
  expect(byKey.get(k('Ganz neu'))).toMatchObject({ status: 'new', bankAccountId: null, defaultAction: 'add' });
  expect(byKey.get(k('Gleich'))).toMatchObject({ status: 'unchanged', defaultAction: 'take_excel', allowed: ['take_excel'] });
  expect(byKey.get(k('Excel'))).toMatchObject({
    status: 'excel_changed', defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'],
    app: { cents: 100, expression: null }, base: { cents: 100, expression: null },
  });
  expect(byKey.get(k('App'))).toMatchObject({ status: 'app_changed', defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'] });
  expect(byKey.get(k('Konflikt'))).toMatchObject({ status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] });
  expect(byKey.get(k('Handwert'))).toMatchObject({ status: 'unchanged', defaultAction: 'take_excel', base: null });
  expect(byKey.get(k('Handwert2'))).toMatchObject({ status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] });
  expect(byKey.get(k('Geleert'))).toMatchObject({
    status: 'app_changed', defaultAction: 'keep_app', app: null, base: { cents: 100, expression: null },
  });
  expect(byKey.get(`balance:${MONTH}#id:${missingId}`)).toMatchObject({
    status: 'missing_in_excel', bankAccountId: missingId, excel: null, defaultAction: 'keep', allowed: ['keep', 'delete'],
  });
  expect(rows).toHaveLength(cases.length + 2);
});

test('a sheet without the block yields no balance rows', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const id = createBankAccount(db, { name: 'Bank ohne Block' }).id;
  setState(db, id, 100, 100);
  expect(reconcileBalances(db, { ...sheet, balances: null }, MONTH, {})).toEqual([]);
});
