import { describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createTransaction, deleteTransaction, updateTransaction } from '../src/ledger/transactions.ts';
import { applyStatementImport, fingerprintOf, type ImportStatementsOp } from '../src/statements/store.ts';
import { planStatements, type StatementPlan } from '../src/statements/plan.ts';
import { disableParty } from '../src/suggestions/rules.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, fixtureFile, freshDb, statementFile } from './statement-helpers.ts';

const GIRO = 'DE89370400440532013000';

// Ein Auszugsbuchung mit Standardwerten (Kaffee am 5. März).
function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Ein Vorschlag pro IBAN als Auswahl: neues Bankkonto, Buchungskonto wie vorgeschlagen.
function choicesFor(db: ReturnType<typeof freshDb>, files: StatementFile[]): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? 'new:Bank' };
  }
  return choices;
}

// Speichert einen Auszug mit einer Buchung über den regulären Schreibpfad.
function storeStatement(db: ReturnType<typeof freshDb>, bankAccountId: number, from: string, to: string, opening: number, closing: number, lines: { line: StatementLine; booking: ImportStatementsOp['statements'][number]['lines'][number]['booking']; skipped?: boolean }[]): void {
  db.prepare("INSERT INTO import_files (file_name, sha256, imported_at, content) VALUES ('stored.pdf', ?, '2026-06-30', X'00')")
    .run(`${from}${to}`);
  const fileId = Number((db.prepare('SELECT MAX(id) AS id FROM import_files').get() as { id: number }).id);
  const op: ImportStatementsOp = {
    type: 'importStatements', rebook: [], pairs: [],
    statements: [{
      bankAccountId, from, to, openingCents: opening, closingCents: closing, fileId,
      lines: lines.map(({ line: l, booking, skipped = false }) => ({
        ...l, fingerprint: fingerprintOf(l), occurrence: 1, skipped, booking,
      })),
    }],
  };
  applyStatementImport(db, op, []);
}

describe('Auszüge planen', () => {
  test('an ignored account is left out of the plan and needs no other choice', async () => {
    const db = freshDb();
    const files = [await fixtureFile('finanzreport-2025-03-ok.pdf')];
    const proposals = proposeStatementAccounts(db, files);
    expect(proposals.length).toBe(2);
    const [keep, drop] = proposals;
    const plan = planStatements(db, files, {
      [keep!.iban]: { bank: keep!.bank, account: keep!.account ?? 'new:Bank' },
      [drop!.iban]: { ignore: true },
    });
    expect(plan.statements.map((s) => s.iban)).toEqual([keep!.iban]);
  });

  test('March is all new, months and savings included', async () => {
    const db = freshDb();
    const files = [await fixtureFile('finanzreport-2025-03-ok.pdf')];
    const plan = planStatements(db, files, choicesFor(db, files));
    const giro = plan.statements.find((s) => s.account === 'new:Bank')!;
    const savings = plan.statements.find((s) => s.account === 'new:Tagesgeld')!;
    expect(plan.statements).toHaveLength(2);
    expect(giro.rows).toHaveLength(6);
    expect(giro.rows.every((r) => r.booking === 'new' && r.previous === null)).toBe(true);
    expect(giro.duplicates).toBe(0);
    expect(giro.gaps).toEqual([]);
    expect(giro.stands).toEqual([{ month: '2025-03', cents: 217330, conflict: false }]);
    expect(savings.rows).toHaveLength(1);
    expect(savings.stands).toEqual([{ month: '2025-03', cents: 500410, conflict: false }]);
  });

  test('the upload order does not matter', async () => {
    const db = freshDb();
    const march = await fixtureFile('finanzreport-2025-03-ok.pdf');
    const april = await fixtureFile('finanzreport-2025-04-ok.pdf');
    const choices = choicesFor(db, [march, april]);
    const inOrder = planStatements(db, [april, march], choices);
    const reversed = planStatements(db, [march, april], choices);
    expect(inOrder).toEqual(reversed);
    expect(reversed.statements.flatMap((s) => s.gaps)).toEqual([]);
  });

  test('two identical coffees are two rows, overlapping files count once', () => {
    const db = freshDb();
    const coffee = line();
    const first = statementFile('a.pdf', [account({ iban: GIRO, lines: [coffee, coffee] })]);
    const second = statementFile('b.pdf', [account({ iban: GIRO, lines: [coffee, coffee] })]);
    const plan = planStatements(db, [first, second], choicesFor(db, [first, second]));
    const [a, b] = plan.statements;
    expect(a!.rows.map((r) => r.key.split('|')[2])).toEqual(['1', '2']);
    expect(a!.duplicates).toBe(0);
    expect(b!.rows).toEqual([]);
    expect(b!.duplicates).toBe(2);
  });

  test('a repeated statement shows only duplicates, also after editing the booking', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const bank = createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    const coffee = line();
    const tx = createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }] });
    storeStatement(db, bank.id, '2025-03-01', '2025-03-31', 0, -350, [{ line: coffee, booking: { id: tx.id } }]);
    updateTransaction(db, tx.id, { date: '2025-03-06', accountId: ledger.id, text: 'Geändert', lines: [{ categoryId: null, amountCents: -400 }] });

    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [coffee], openingCents: 0, closingCents: -350 })])];
    const plan = planStatements(db, files, {});
    expect(plan.statements[0]!.rows).toEqual([]);
    expect(plan.statements[0]!.duplicates).toBe(1);
  });

  test('deleted and skipped lines come back preselected as skip', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const bank = createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    const deleted = line({ cents: -100, rawText: 'GELÖSCht', counterparty: 'Alt' });
    const skipped = line({ cents: -200, rawText: 'ÜBERSPRUNGEN', counterparty: 'Neu' });
    const tx = createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Alt', lines: [{ categoryId: null, amountCents: -100 }] });
    storeStatement(db, bank.id, '2025-03-01', '2025-03-31', 0, -300, [
      { line: deleted, booking: { id: tx.id } },
      { line: skipped, booking: null, skipped: true },
    ]);
    deleteTransaction(db, tx.id);

    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [deleted, skipped], openingCents: 0, closingCents: -300 })])];
    const rows = planStatements(db, files, {}).statements[0]!.rows;
    expect(rows.map((r) => [r.previous, r.booking])).toEqual([['deleted', 'skip'], ['skipped', 'skip']]);
  });

  test('gaps to earlier and later statements', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const bank = createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    // Gespeicherter März endet bei 1000, gespeicherter Mai beginnt bei 1500.
    storeStatement(db, bank.id, '2025-03-01', '2025-03-31', 0, 1000, []);
    storeStatement(db, bank.id, '2025-05-01', '2025-05-31', 1500, 1500, []);
    // Session: April beginnt bei 900 (Lücke davor), Juni endet bei 1200 (Lücke danach fehlt, da kein Auszug).
    const april = statementFile('april.pdf', [account({ iban: GIRO, from: '2025-04-01', to: '2025-04-30', openingCents: 900, closingCents: 1400 })]);
    const plan = planStatements(db, [april], {});
    expect(plan.statements[0]!.gaps).toEqual([
      { side: 'before', date: '2025-04-01', expectedCents: 1000, actualCents: 900 },
      { side: 'after', date: '2025-04-30', expectedCents: 1400, actualCents: 1500 },
    ]);
  });

  test('a statement ending mid-month yields no balance for that month', () => {
    const db = freshDb();
    const files = [statementFile('mid.pdf', [account({ iban: GIRO, from: '2025-03-01', to: '2025-03-20' })])];
    const plan: StatementPlan = planStatements(db, files, choicesFor(db, files));
    expect(plan.statements[0]!.stands).toEqual([]);
  });

  test('a statement over two months yields both balances', () => {
    const db = freshDb();
    const lines = [line({ bookingDate: '2025-02-10', cents: -100 }), line({ bookingDate: '2025-03-05', cents: -200 })];
    const files = [statementFile('two.pdf', [account({ iban: GIRO, from: '2025-02-01', to: '2025-03-31', openingCents: 1000, closingCents: 700, lines })])];
    const plan = planStatements(db, files, choicesFor(db, files));
    expect(plan.statements[0]!.stands).toEqual([
      { month: '2025-02', cents: 900, conflict: false },
      { month: '2025-03', cents: 700, conflict: false },
    ]);
  });
});

test('suggestionsOff is set only for a switched-off counterparty', () => {
  const db = freshDb();
  disableParty(db, 'Bäckerei');
  const files = [statementFile('giro.pdf', [account({ iban: GIRO, lines: [line({ counterparty: 'Bäckerei' }), line({ counterparty: 'Anderes', cents: -100, rawText: 'X' })] })])];
  const rows = planStatements(db, files, choicesFor(db, files)).statements[0]!.rows;
  expect(rows.find((r) => r.counterparty === 'Bäckerei')?.suggestionsOff).toBe(true);
  expect(rows.find((r) => r.counterparty === 'Anderes')?.suggestionsOff).toBe(false);
});

test('a row without a counterparty is never switched off', () => {
  const db = freshDb();
  db.prepare("INSERT INTO suggestion_rules (kind, pattern, normalized, text, category_id) VALUES ('off', '', '', NULL, NULL)").run();
  const files = [statementFile('giro.pdf', [account({ iban: GIRO, lines: [line({ counterparty: null, operation: '' })] })])];
  expect(planStatements(db, files, choicesFor(db, files)).statements[0]!.rows[0]!.suggestionsOff).toBe(false);
});
