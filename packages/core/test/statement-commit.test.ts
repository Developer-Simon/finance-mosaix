import { describe, expect, test } from 'vitest';
import { createBankAccount, listBankAccounts } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { rememberedCategory, TRANSFER_CATEGORY } from '../src/ledger/metaCategory.ts';
import { createTransaction, deleteTransaction, listTransactions } from '../src/ledger/transactions.ts';
import { UnresolvedConflictsError } from '../src/errors.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import type { ConfirmationFile } from '../src/statements/confirmations.ts';
import { depositsByContractRef, listDeposits } from '../src/deposits/store.ts';
import { proposeStatementAccounts, type AccountChoices, type LedgerTarget, type StatementFile } from '../src/statements/accounts.ts';
import { planStatements, type PlannedStatement } from '../src/statements/plan.ts';
import { fingerprintOf } from '../src/statements/store.ts';
import { fixtureFile, freshDb } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

// Eine Auswahl je unbekannter IBAN; ledger überschreibt das Buchungskonto.
function choicesFor(db: Db, files: StatementFile[], ledger?: LedgerTarget): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: ledger ?? p.account ?? 'new:Bank' };
  }
  return choices;
}

const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;
const rowsOf = (plan: { statements: PlannedStatement[] }) => plan.statements.flatMap((s) => s.rows);
const giroOf = (plan: { statements: PlannedStatement[] }): PlannedStatement => plan.statements.find((s) => s.rows.length === 6)!;
const savingsOf = (plan: { statements: PlannedStatement[] }): PlannedStatement => plan.statements.find((s) => s.rows.length === 1)!;

// Ein Rückruf, der die Anzahl der Sicherungen zählt.
function spyBackup(): { backup: () => string; calls: () => number } {
  let calls = 0;
  return { backup: () => { calls += 1; return 'backup.db'; }, calls: () => calls };
}

const MARCH = 'finanzreport-2025-03-ok.pdf';
const APRIL = 'finanzreport-2025-04-ok.pdf';
const MAY = 'finanzreport-2025-05-ok.pdf';

describe('Übernahme der Auszüge', () => {
  test('imports March, April and May as one undo step', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH), await fixtureFile(APRIL), await fixtureFile(MAY)];
    const expected = rowsOf(planStatements(db, files, choicesFor(db, files))).length;
    const spy = spyBackup();
    const result = commitStatements(db, h, spy.backup, { files, accounts: choicesFor(db, files), decisions: {} });
    expect(result.created).toBe(expected);
    expect(spy.calls()).toBe(1);
    const stands = (db.prepare("SELECT statement_cents AS c FROM balance_checks WHERE month = '2025-05'").all() as { c: number }[])
      .map((r) => r.c);
    expect(stands).toEqual(expect.arrayContaining([499840, 550820]));

    h.undo();
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM balance_checks WHERE statement_cents IS NOT NULL')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM bank_accounts')).toBeGreaterThan(0);

    // Derselbe Import plant danach wieder alles als neu.
    const again = planStatements(db, files, choicesFor(db, files));
    expect(rowsOf(again).every((r) => r.booking === 'new' && r.previous === null)).toBe(true);
  });

  test('a repeated import changes nothing', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH)];
    const first = commitStatements(db, h, () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    const txCount = count(db, 'SELECT COUNT(*) AS n FROM transactions');
    const second = commitStatements(db, h, () => 'b', { files, accounts: {}, decisions: {} });
    expect(second.created).toBe(0);
    expect(second.canUndo).toBe(first.canUndo);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(txCount);
    // Es gibt nur den einen Undo-Schritt des ersten Imports.
    h.undo();
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(0);
  });

  test('a new booking carries date, text, note and category', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const row = giroOf(plan).rows[0]!;
    const category = createCategory(db, { name: 'Test', parentId: null }).id;
    const decisions: Record<string, RowDecision> = { [row.key]: { text: 'Kaffee', categoryId: category } };
    commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choicesFor(db, files), decisions });
    const tx = listTransactions(db, {}).find((t) => t.date === row.bookingDate && t.text === 'Kaffee')!;
    expect(tx).toBeDefined();
    expect(tx.dateIsEstimated).toBe(false);
    expect(tx.note).toBe(row.rawText);
    expect(tx.lines).toHaveLength(1);
    expect(tx.lines[0]!.categoryId).toBe(category);
  });

  test('linking keeps Excel text and lines, takes date and appends the note', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const plain = planStatements(db, files, choicesFor(db, files));
    const row = giroOf(plain).rows[0]!;
    const accountId = createAccount(db, 'Bank').id;
    const category = createCategory(db, { name: 'Test', parentId: null }).id;
    const txId = createTransaction(db, {
      date: `${row.bookingDate.slice(0, 7)}-01`, dateIsEstimated: true, accountId, text: 'Excel-Text', note: 'alt',
      lines: [{ categoryId: category, amountCents: row.cents }],
    }).id;
    const result = commitStatements(db, new LedgerHistory(db), () => 'b', {
      files, accounts: choicesFor(db, files, accountId), decisions: {},
    });
    expect(result.linked).toBe(1);
    const tx = listTransactions(db, {}).find((t) => t.id === txId)!;
    expect(tx.text).toBe('Excel-Text');
    expect(tx.date).toBe(row.bookingDate);
    expect(tx.dateIsEstimated).toBe(false);
    expect(tx.note).toBe(`alt\n${row.rawText}`);
    expect(tx.lines).toHaveLength(1);
    expect(tx.lines[0]!.categoryId).toBe(category);
  });

  test('after linking, a repeated import reports only unchanged rows', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH)];
    const plain = planStatements(db, files, choicesFor(db, files));
    const accountId = createAccount(db, 'Bank').id;
    createTransaction(db, {
      date: '2025-03-01', dateIsEstimated: true, accountId, text: 'Excel-Text',
      lines: [{ categoryId: null, amountCents: giroOf(plain).rows[0]!.cents }],
    });
    commitStatements(db, h, () => 'b', { files, accounts: choicesFor(db, files, accountId), decisions: {} });
    const again = commitStatements(db, h, () => 'b', { files, accounts: {}, decisions: {} });
    expect(again).toMatchObject({ created: 0, linked: 0, skipped: 0 });
  });

  test('a transfer pair is neutral: the total difference stays 0', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH), await fixtureFile(APRIL), await fixtureFile(MAY)];
    const result = commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    expect(result.pairs).toBeGreaterThan(0);
    const transferId = rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name);
    const sum = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM transaction_lines WHERE category_id = ?')
      .get(transferId) as { s: number }).s;
    expect(sum).toBe(0);
  });

  test('the counterpart arriving later completes the pair and keeps a chosen category', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    // Die Mai-Datei wird in Giro- und Tagesgeld-Auszug getrennt, damit das Gegenkonto erst später kommt.
    const may = await fixtureFile(MAY);
    const giroOnly: StatementFile = { ...may, statement: { ...may.statement, accounts: may.statement.accounts.filter((a) => a.kind === 'giro') } };
    const savingsOnly: StatementFile = { ...may, statement: { ...may.statement, accounts: may.statement.accounts.filter((a) => a.kind === 'savings') } };
    const savingsIban = savingsOnly.statement.accounts[0]!.iban;
    const first = planStatements(db, [giroOnly], choicesFor(db, [giroOnly]));
    const transferRow = first.statements[0]!.rows.find((r) => r.counterpartyIban?.replace(/\s/g, '') === savingsIban)!;
    const chosen = createCategory(db, { name: 'Sparen', parentId: null }).id;
    commitStatements(db, h, () => 'b', {
      files: [giroOnly], accounts: choicesFor(db, [giroOnly]), decisions: { [transferRow.key]: { categoryId: chosen } },
    });
    const second = commitStatements(db, h, () => 'b', { files: [savingsOnly], accounts: choicesFor(db, [savingsOnly]), decisions: {} });
    expect(second.pairs).toBe(1);
    const giroSide = db.prepare('SELECT transaction_id AS tx FROM statement_sources WHERE fingerprint = ?')
      .get(fingerprintOf(transferRow)) as { tx: number };
    expect(listTransactions(db, {}).find((t) => t.id === giroSide.tx)!.lines[0]!.categoryId).toBe(chosen);
  });

  test('a renamed transfer category is used', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH), await fixtureFile(APRIL), await fixtureFile(MAY)];
    const transferId = rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name);
    db.prepare('UPDATE categories SET name = ? WHERE id = ?').run('Umbuchung', transferId);
    const result = commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    expect(result.pairs).toBeGreaterThan(0);
    expect(rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name)).toBe(transferId);
  });

  test('open rows, foreign links and contradicting partners are rejected before the backup', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const row = giroOf(plan).rows[0]!;
    const accountId = createAccount(db, 'Bank').id;
    // Zwei gleiche Buchungen im Monat: die Zeile bleibt offen.
    for (let i = 0; i < 2; i += 1) {
      createTransaction(db, { date: '2025-03-10', accountId, text: `Kandidat ${i}`, lines: [{ categoryId: null, amountCents: row.cents }] });
    }
    const accounts = choicesFor(db, files, accountId);
    const spy = spyBackup();
    expect(() => commitStatements(db, new LedgerHistory(db), spy.backup, { files, accounts, decisions: {} }))
      .toThrow(UnresolvedConflictsError);
    const other = giroOf(plan).rows[1]!;
    expect(() => commitStatements(db, new LedgerHistory(db), spy.backup, {
      files, accounts: choicesFor(db, files), decisions: { [other.key]: { booking: { link: 999999 } } },
    })).toThrow(UnresolvedConflictsError);
    expect(() => commitStatements(db, new LedgerHistory(db), spy.backup, {
      files, accounts: choicesFor(db, files), decisions: { [other.key]: { partner: 'source:999999' } },
    })).toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
  });

  test('a booking deleted after the preview is reported and nothing is written', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const row = giroOf(plan).rows[0]!;
    const accountId = createAccount(db, 'Bank').id;
    const txId = createTransaction(db, {
      date: '2025-03-10', accountId, text: 'Kandidat', lines: [{ categoryId: null, amountCents: row.cents }],
    }).id;
    const preview = planStatements(db, files, choicesFor(db, files, accountId));
    const link = giroOf(preview).rows[0]!;
    expect(link.candidates.map((c) => c.transactionId)).toContain(txId);
    deleteTransaction(db, txId);
    const spy = spyBackup();
    expect(() => commitStatements(db, new LedgerHistory(db), spy.backup, {
      files, accounts: choicesFor(db, files, accountId), decisions: { [link.key]: { booking: { link: txId } } },
    })).toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources')).toBe(0);
  });

  test('skipped and deleted lines can be booked later', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const giro = giroOf(plan);
    const [skippedRow, deletedRow] = [giro.rows[0]!, giro.rows[1]!];
    const first = commitStatements(db, h, () => 'b', {
      files, accounts: choicesFor(db, files), decisions: { [skippedRow.key]: { booking: 'skip' } },
    });
    expect(first.skipped).toBe(1);
    const deletedSource = (db.prepare('SELECT id FROM statement_sources WHERE fingerprint = ? AND occurrence = 1')
      .get(fingerprintOf(deletedRow)) as { id: number }).id;
    const bookingOf = (db.prepare('SELECT transaction_id AS id FROM statement_sources WHERE id = ?').get(deletedSource) as { id: number }).id;
    deleteTransaction(db, bookingOf);

    const second = commitStatements(db, h, () => 'b', {
      files, accounts: {}, decisions: { [skippedRow.key]: { booking: 'new' }, [deletedRow.key]: { booking: 'new' } },
    });
    expect(second.created).toBe(2);
    const stored = db.prepare('SELECT transaction_id AS tx, skipped FROM statement_sources WHERE fingerprint IN (?, ?)')
      .all(fingerprintOf(skippedRow), fingerprintOf(deletedRow)) as { tx: number | null; skipped: number }[];
    expect(stored.every((s) => s.tx !== null && s.skipped === 0)).toBe(true);
  });

  test('an Excel bank account without IBAN receives it', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const giroIban = files[0]!.statement.accounts.find((a) => a.kind === 'giro')!.iban;
    const accountId = createAccount(db, 'Bank').id;
    const bankId = createBankAccount(db, { name: 'Girokonto ohne IBAN', accountId: null }).id;
    expect(listBankAccounts(db).find((b) => b.id === bankId)!.iban).toBeNull();
    const choices = choicesFor(db, files, accountId);
    choices[giroIban] = { bank: { bankAccountId: bankId }, account: accountId };
    commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choices, decisions: {} });
    const bank = listBankAccounts(db).find((b) => b.id === bankId)!;
    expect(bank.iban).toBe(giroIban);
    expect(bank.accountId).toBe(accountId);
  });

  test('a new account gets the chosen kind, an existing one keeps its own', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const giroIban = files[0]!.statement.accounts.find((a) => a.kind === 'giro')!.iban;
    const bankId = createBankAccount(db, { name: 'Alt', kind: 'savings', accountId: null }).id;
    const choices: AccountChoices = {};
    for (const p of proposeStatementAccounts(db, files)) {
      if (p.settled) continue;
      choices[p.iban] = p.iban === giroIban
        ? { bank: { bankAccountId: bankId }, account: p.account ?? 'new:Bank' }
        : { bank: { create: { name: 'Neu', kind: 'broker_cash' } }, account: p.account ?? 'new:Bank' };
    }
    commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choices, decisions: {} });
    const banks = listBankAccounts(db);
    expect(banks.find((b) => b.id === bankId)).toMatchObject({ iban: giroIban, kind: 'savings' });
    expect(banks.filter((b) => b.name === 'Neu').every((b) => b.kind === 'broker_cash')).toBe(true);
  });

  test('a missing kind is rejected before the backup', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const choices: AccountChoices = {};
    for (const p of proposeStatementAccounts(db, files)) {
      if (p.settled) continue;
      const name = (p.bank as { create: { name: string } }).create.name;
      choices[p.iban] = { bank: { create: { name, kind: null } }, account: p.account ?? 'new:Bank' };
    }
    const spy = spyBackup();
    expect(() => commitStatements(db, new LedgerHistory(db), spy.backup, { files, accounts: choices, decisions: {} }))
      .toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM bank_accounts')).toBe(0);
  });

  test('the same file is stored once', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const march = await fixtureFile(MARCH);
    commitStatements(db, h, () => 'b', { files: [march, march], accounts: choicesFor(db, [march]), decisions: {} });
    expect(count(db, `SELECT COUNT(*) AS n FROM import_files WHERE sha256 = '${march.sha256}'`)).toBe(1);
    commitStatements(db, h, () => 'b', { files: [march], accounts: {}, decisions: {} });
    expect(count(db, `SELECT COUNT(*) AS n FROM import_files WHERE sha256 = '${march.sha256}'`)).toBe(1);
  });

  test('a different existing balance counts as conflict', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH)];
    const giroIban = files[0]!.statement.accounts.find((a) => a.kind === 'giro')!.iban;
    const accountId = createAccount(db, 'Bank').id;
    const bankId = createBankAccount(db, { name: 'Giro', iban: giroIban, accountId }).id;
    h.apply([{ type: 'setBalance', bankAccountId: bankId, month: '2025-03', value: { cents: 100, expression: null }, source: 'manual' }]);
    const result = commitStatements(db, h, () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    expect(result.conflicts).toBe(1);
    const stand = db.prepare('SELECT amount_cents AS amount, statement_cents AS statement FROM balance_checks WHERE bank_account_id = ? AND month = ?')
      .get(bankId, '2025-03') as { amount: number; statement: number };
    expect(stand.amount).toBe(100);
    expect(stand.statement).not.toBeNull();
  });
});

describe('Bestätigungen und Auszüge als ein Schritt', () => {
  const confirmation = (n: number): ConfirmationFile => ({
    sha256: `conf-sha-${n}`,
    confirmation: { bank: 'Beispiel Bank', contractRef: `FDA_${n}`, principalCents: 1_000_000, rateMilli: 3100, months: 60, start: '2025-06-01', maturity: '2030-06-01' },
  });
  const newDeposit = (name: string) => ({ files: [confirmation(1)], decisions: { 'conf-sha-1': { as: 'new' as const, name, mode: 'end' as const } } });

  test('one statement and one confirmation: deposits is 1, undo and redo take both back', async () => {
    const plain = freshDb();
    const files = [await fixtureFile(MARCH)];
    const expected = commitStatements(plain, new LedgerHistory(plain), () => 'b', { files, accounts: choicesFor(plain, files), decisions: {} });

    const db = freshDb();
    const h = new LedgerHistory(db);
    const spy = spyBackup();
    const result = commitStatements(db, h, spy.backup, { files, accounts: choicesFor(db, files), decisions: {}, confirmations: newDeposit('Festgeld Test') });
    expect(result.deposits).toBe(1);
    expect(result.created).toBe(expected.created);
    expect(spy.calls()).toBe(1);
    expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Festgeld Test']);

    h.undo();
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
    expect(listDeposits(db)).toHaveLength(0);

    h.redo();
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBeGreaterThan(0);
    expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Festgeld Test']);
    expect(depositsByContractRef(db).has('FDA_1')).toBe(true);
  });

  test('only a confirmation: deposit is created, month is null, needsSplit is false, no import file is stored', () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const result = commitStatements(db, h, () => 'b', { files: [], accounts: {}, decisions: {}, confirmations: newDeposit('Festgeld Solo') });
    expect(result).toMatchObject({ deposits: 1, month: null, needsSplit: false, created: 0 });
    expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Festgeld Solo']);
    expect(count(db, 'SELECT COUNT(*) AS n FROM import_files')).toBe(0);
  });

  test('a confirmation with a problem throws before backup, bookings or bank accounts are written', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const files = [await fixtureFile(MARCH)];
    const spy = spyBackup();
    const broken = { files: [confirmation(1)], decisions: { 'conf-sha-1': { as: 'new' as const, name: '', mode: 'end' as const } } };
    expect(() => commitStatements(db, h, spy.backup, { files, accounts: choicesFor(db, files), decisions: {}, confirmations: broken }))
      .toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM bank_accounts')).toBe(0);
    expect(listDeposits(db)).toHaveLength(0);
  });
});
