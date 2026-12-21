import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createBankAccount } from '../src/balances/bankAccounts';
import { commitImport, parseWorkbook, previewImport } from '../src/import';
import type { CommitRequest, ParsedSheet } from '../src/import';
import { LedgerHistory } from '../src/ledger/history';
import { listAccounts } from '../src/ledger/accounts';
import { getTransaction, listTransactions } from '../src/ledger/transactions';
import { balanceReport, listBankAccounts } from '../src/balances';
import { DuplicateNameError } from '../src/errors';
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

const backup = (): string => '/tmp/x';

const accountId = (db: Db, name: string): number => listAccounts(db).find((a) => a.name === name)!.id;

/** Anfrage für den Juni-Import der SampleDE-Datei mit den angegebenen Bankkonto-Zielen. */
const sampleRequest = async (bankAccounts: Record<string, BankTarget> = {}): Promise<CommitRequest> => {
  const data = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
  const workbook = await parseWorkbook(data);
  return {
    fileName: 'SampleDE.xlsx', data, workbook,
    sheets: [{ name: workbook.sheets[0]!.name, month: MONTH }],
    columns: {}, accounts: {}, bankAccounts, decisions: {},
  };
};

test('first import creates bank accounts, aliases and balances', async () => {
  const db = freshDb();
  const req = await sampleRequest({ 'Account 01': { create: { name: 'Giro', account: 'new:Sample Bank' } } });
  const res = commitImport(db, new LedgerHistory(db), backup, req);
  expect(res.balances).toBe(4);

  const banks = listBankAccounts(db);
  expect(banks.map((b) => b.name)).toEqual(['Giro', 'Account 02', 'Account 03', 'Account 04']);
  expect(banks[0]!.accountId).toBe(accountId(db, 'Sample Bank'));
  expect(db.prepare('SELECT source_name, bank_account_id FROM bank_account_aliases').all())
    .toEqual([{ source_name: 'Account 01', bank_account_id: banks[0]!.id }]);

  const checks = db.prepare(
    `SELECT b.name AS name, c.amount_cents AS cents, c.excel_cents AS excel
       FROM balance_checks c JOIN bank_accounts b ON b.id = c.bank_account_id WHERE c.month = ? ORDER BY b.id`,
  ).all(MONTH);
  expect(checks).toEqual([
    { name: 'Giro', cents: 335023, excel: 335023 },
    { name: 'Account 02', cents: 1688985, excel: 1688985 },
    { name: 'Account 03', cents: 257291, excel: 257291 },
    { name: 'Account 04', cents: 4574367, excel: 4574367 },
  ]);
  expect(balanceReport(db, MONTH).total.diffCents).toBe(-1832);
});

test('re-importing June after the split keeps the split', async () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  commitImport(db, history, backup, await sampleRequest());
  history.apply([{
    type: 'setSplit', month: MONTH,
    amounts: [{ accountId: accountId(db, 'Sample Bank'), cents: 100000 }, { accountId: accountId(db, 'Sample Broker'), cents: 50000 }],
  }]);
  const split = () => db.prepare('SELECT account_id, month, amount_cents FROM opening_split ORDER BY account_id').all();
  const before = split();
  expect(before).toHaveLength(2);

  commitImport(db, history, backup, await sampleRequest());
  expect(split()).toEqual(before);
});

test('undo takes back balances and openings of the import', async () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const state = () => ({
    checks: db.prepare('SELECT * FROM balance_checks ORDER BY bank_account_id').all(),
    totals: db.prepare('SELECT * FROM opening_totals ORDER BY month').all(),
  });
  const before = state();
  commitImport(db, history, backup, await sampleRequest({ 'Account 01': { create: { name: 'Giro', account: null } } }));
  expect(state().checks).toHaveLength(4);
  expect(state().totals).toHaveLength(1);

  history.undo();
  expect(state()).toEqual(before);
});

/**
 * Ein Buch mit dem Juni-Import. Zeile 1 wird danach zur offenen Korrektur ohne Excel-Herkunft:
 * sie hat dieselben Werte wie die Excel-Zeile, nur ein optionaler neuer Text weicht ab.
 */
const bookWithOpenCorrection = async (editText: string | null = null) => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const req = await sampleRequest();
  commitImport(db, history, backup, req);
  const id = (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE excel_nr = 1').get() as { id: number }).id;
  db.prepare('DELETE FROM import_sources WHERE transaction_id = ?').run(id);
  db.prepare('UPDATE transactions SET is_correction = 1, text = COALESCE(?, text) WHERE id = ?').run(editText, id);
  return { db, history, req, correctionId: id };
};

test('a copied correction is adopted', async () => {
  const { db, history, req, correctionId } = await bookWithOpenCorrection();
  const row = previewImport(db, req)[0]!.rows.find((r) => r.excelNr === 1)!;
  expect(row).toMatchObject({ status: 'unchanged', adopted: true, transactionId: correctionId, defaultAction: 'take_excel' });

  commitImport(db, history, backup, req);
  expect(balanceReport(db, MONTH).pending).toEqual([]);
  expect(listTransactions(db, { month: MONTH })).toHaveLength(62);
});

test('an edited correction asks', async () => {
  const { db, req, correctionId } = await bookWithOpenCorrection('Korrektur von Hand');
  const row = previewImport(db, req)[0]!.rows.find((r) => r.excelNr === 1)!;
  expect(row).toMatchObject({
    status: 'conflict', correction: true, transactionId: correctionId, base: null, defaultAction: null, allowed: ['take_excel', 'add'],
  });
});

test('take_excel adopts the edited correction', async () => {
  const { db, history, req, correctionId } = await bookWithOpenCorrection('Korrektur von Hand');
  commitImport(db, history, backup, { ...req, decisions: { [`${MONTH}#1`]: 'take_excel' } });
  expect(getTransaction(db, correctionId).excelNr).toBe(1);
  expect(balanceReport(db, MONTH).pending).toEqual([]);
});

test('add books a second booking and keeps the correction open', async () => {
  const { db, history, req, correctionId } = await bookWithOpenCorrection('Korrektur von Hand');
  commitImport(db, history, backup, { ...req, decisions: { [`${MONTH}#1`]: 'add' } });
  expect(balanceReport(db, MONTH).pending.map((p) => p.transactionId)).toEqual([correctionId]);
  expect(listTransactions(db, { month: MONTH })).toHaveLength(63);
});

test('two Excel names on one bank account are rejected', async () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  const req = await sampleRequest({ 'Account 01': { bankAccountId: giro }, 'Account 02': { bankAccountId: giro } });
  expect(() => previewImport(db, req)).toThrow(DuplicateNameError);
});
