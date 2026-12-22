import { describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createTransaction } from '../src/ledger/transactions.ts';
import { applyStatementImport, fingerprintOf, type ImportStatementsOp } from '../src/statements/store.ts';
import { planStatements, type StatementPlan, type StatementRow } from '../src/statements/plan.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { uniqueMatches } from '../src/statements/match.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, fixtureFile, freshDb, statementFile } from './statement-helpers.ts';

const GIRO = 'DE89370400440532013000';
const TAGESGELD = 'DE62370400440532013001';
const FREMD = 'DE24500105171254404927';

// Auszugsbuchung mit Standardwerten (Kaffee am 5. März, Giro).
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

// Speichert einen Auszug mit Buchungen über den regulären Schreibpfad.
function storeStatement(db: ReturnType<typeof freshDb>, bankAccountId: number, lines: { line: StatementLine; booking: ImportStatementsOp['statements'][number]['lines'][number]['booking'] }[]): void {
  db.prepare("INSERT INTO import_files (file_name, sha256, imported_at, content) VALUES ('stored.pdf', 'stored', '2026-06-30', X'00')").run();
  const fileId = Number((db.prepare('SELECT MAX(id) AS id FROM import_files').get() as { id: number }).id);
  const op: ImportStatementsOp = {
    type: 'importStatements', rebook: [], pairs: [],
    statements: [{
      bankAccountId, from: '2025-03-01', to: '2025-03-31', openingCents: 0, closingCents: 0, fileId,
      lines: lines.map(({ line: l, booking }) => ({ ...l, fingerprint: fingerprintOf(l), occurrence: 1, skipped: false, booking })),
    }],
  };
  applyStatementImport(db, op, []);
}

// Zwei Auszüge (Giro und Tagesgeld) im März mit den gegebenen Zeilen.
function pairFiles(giro: StatementLine[], savings: StatementLine[]): StatementFile[] {
  return [
    statementFile('giro.pdf', [account({ iban: GIRO, lines: giro })]),
    statementFile('savings.pdf', [account({ iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings', lines: savings })]),
  ];
}

function planPair(giro: StatementLine[], savings: StatementLine[]): { plan: StatementPlan; giroRows: StatementRow[]; savingsRows: StatementRow[] } {
  const db = freshDb();
  const files = pairFiles(giro, savings);
  const plan = planStatements(db, files, choicesFor(db, files));
  return {
    plan,
    giroRows: plan.statements.find((s) => s.iban === GIRO)!.rows,
    savingsRows: plan.statements.find((s) => s.iban === TAGESGELD)!.rows,
  };
}

describe('Buchungen und Überträge zuordnen', () => {
  test('one Excel booking and one line are linked', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    // Excel-Buchung als zwei Teilzeilen mit gleichem Netto.
    const tx = createTransaction(db, {
      date: '2025-03-05', accountId: ledger.id, text: 'Bäckerei',
      lines: [{ categoryId: null, amountCents: -100 }, { categoryId: null, amountCents: -250 }],
    });
    db.prepare(
      "INSERT INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at) VALUES (?, 'alt.xlsx', 'Blatt', '2025-03', 7, '2026-06-30', '2026-06-30')",
    ).run(tx.id);
    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line()], closingCents: -350 })])];
    const row = planStatements(db, files, {}).statements[0]!.rows[0]!;
    expect(row.booking).toEqual({ link: tx.id });
    expect(row.open).toEqual([]);
    expect(row.candidates).toEqual([expect.objectContaining({ transactionId: tx.id, excelNr: 7 })]);
  });

  test('a hand-entered booking is a candidate, a correction is not', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    createTransaction(db, {
      date: '2025-03-05', accountId: ledger.id, text: 'Korrektur', isCorrection: true,
      lines: [{ categoryId: null, amountCents: -350 }],
    });
    const hand = createTransaction(db, {
      date: '2025-03-05', accountId: ledger.id, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }],
    });
    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line()], closingCents: -350 })])];
    const row = planStatements(db, files, {}).statements[0]!.rows[0]!;
    expect(row.candidates.map((c) => c.transactionId)).toEqual([hand.id]);
    expect(row.booking).toEqual({ link: hand.id });
  });

  test('two lines for one booking, or two bookings for one line, stay open', () => {
    // Zwei gleiche Zeilen, eine Buchung.
    const first = freshDb();
    const ledgerA = createAccount(first, 'Girokonto');
    createBankAccount(first, { name: 'Giro', iban: GIRO, accountId: ledgerA.id });
    createTransaction(first, { date: '2025-03-05', accountId: ledgerA.id, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }] });
    const twoLines = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line(), line()], closingCents: -700 })])];
    const rowsA = planStatements(first, twoLines, {}).statements[0]!.rows;
    expect(rowsA.map((r) => [r.booking, r.open])).toEqual([[null, ['booking']], [null, ['booking']]]);

    // Eine Zeile, zwei Buchungen.
    const second = freshDb();
    const ledgerB = createAccount(second, 'Girokonto');
    createBankAccount(second, { name: 'Giro', iban: GIRO, accountId: ledgerB.id });
    for (let i = 0; i < 2; i++) {
      createTransaction(second, { date: '2025-03-05', accountId: ledgerB.id, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }] });
    }
    const oneLine = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line()], closingCents: -350 })])];
    const rowB = planStatements(second, oneLine, {}).statements[0]!.rows[0]!;
    expect(rowB.candidates).toHaveLength(2);
    expect(rowB.booking).toBeNull();
    expect(rowB.open).toEqual(['booking']);
  });

  test('another month, account or amount is no candidate', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const other = createAccount(db, 'Bargeld');
    createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    createTransaction(db, { date: '2025-04-05', accountId: ledger.id, text: 'April', lines: [{ categoryId: null, amountCents: -350 }] });
    createTransaction(db, { date: '2025-03-05', accountId: other.id, text: 'Anderes Konto', lines: [{ categoryId: null, amountCents: -350 }] });
    createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Anderer Betrag', lines: [{ categoryId: null, amountCents: -300 }] });
    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line()], closingCents: -350 })])];
    const row = planStatements(db, files, {}).statements[0]!.rows[0]!;
    expect(row.candidates).toEqual([]);
    expect(row.booking).toBe('new');
    expect(row.open).toEqual([]);
  });

  test('a new ledger account has no candidates', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }] });
    const files = [statementFile('march.pdf', [account({ iban: GIRO, lines: [line()], closingCents: -350 })])];
    const choices: AccountChoices = { [GIRO]: { bank: { create: { name: 'Giro', kind: 'giro' } }, account: 'new:Bank' } };
    const row = planStatements(db, files, choices).statements[0]!.rows[0]!;
    expect(row.candidates).toEqual([]);
    expect(row.booking).toBe('new');
  });

  test('May pairs giro and savings by IBAN', async () => {
    const db = freshDb();
    const files = [await fixtureFile('finanzreport-2025-05-ok.pdf')];
    const plan = planStatements(db, files, choicesFor(db, files));
    const giro = plan.statements.find((s) => s.iban === GIRO)!;
    const savings = plan.statements.find((s) => s.iban === TAGESGELD)!;
    const sentToSavings = giro.rows.find((r) => r.bookingDate === '2025-05-20')!;
    const receivedFromGiro = savings.rows.find((r) => r.bookingDate === '2025-05-21')!;
    expect(sentToSavings.partner).toBe(receivedFromGiro.key);
    expect(receivedFromGiro.partner).toBe(sentToSavings.key);
    expect(sentToSavings.ownTransfer).toBe(true);
    expect(receivedFromGiro.ownTransfer).toBe(true);
    expect(sentToSavings.open).not.toContain('partner');
  });

  test('March does not pair the 125.000 transfers', async () => {
    const db = freshDb();
    const files = [await fixtureFile('finanzreport-2025-03-ok.pdf')];
    const plan = planStatements(db, files, choicesFor(db, files));
    const big = plan.statements.flatMap((s) => s.rows).filter((r) => Math.abs(r.cents) === 12_500_000);
    expect(big).toHaveLength(2);
    for (const row of big) {
      expect(row.partner).toBeNull();
      expect(row.ownTransfer).toBe(false);
    }
  });

  test('a pair forms with a line stored earlier', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const bank = createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    const tx = createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Sparen', lines: [{ categoryId: null, amountCents: -500 }] });
    storeStatement(db, bank.id, [{
      line: line({ cents: -500, rawText: 'SPAREN', counterparty: 'Tagesgeld', counterpartyIban: TAGESGELD }),
      booking: { id: tx.id },
    }]);
    const storedId = (db.prepare('SELECT id FROM statement_sources').get() as { id: number }).id;

    const files = [statementFile('savings.pdf', [account({
      iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings',
      lines: [line({ cents: 500, rawText: 'SPAREN ZURÜCK', counterparty: 'Girokonto', counterpartyIban: GIRO })],
    })])];
    const row = planStatements(db, files, choicesFor(db, files)).statements[0]!.rows[0]!;
    expect(row.partner).toBe(`source:${storedId}`);
    expect(row.ownTransfer).toBe(true);
    expect(row.open).toEqual([]);
  });

  test('six days apart or a foreign IBAN is no pair', () => {
    // Fünf Tage: Paar. Sechs Tage: kein Paar.
    const fiveDays = planPair([line({ cents: -500, bookingDate: '2025-03-01', counterpartyIban: TAGESGELD })],
      [line({ cents: 500, bookingDate: '2025-03-06', counterpartyIban: GIRO })]);
    expect(fiveDays.giroRows[0]!.partner).not.toBeNull();

    const sixDays = planPair([line({ cents: -500, bookingDate: '2025-03-01', counterpartyIban: TAGESGELD })],
      [line({ cents: 500, bookingDate: '2025-03-07', counterpartyIban: GIRO })]);
    expect(sixDays.giroRows[0]!.partner).toBeNull();
    expect(sixDays.savingsRows[0]!.partner).toBeNull();

    // Fremde IBAN auf der Giro-Seite: kein Paar, auch bei passendem Betrag und Tag.
    const foreign = planPair([line({ cents: -500, bookingDate: '2025-03-10', counterpartyIban: FREMD })],
      [line({ cents: 500, bookingDate: '2025-03-10', counterpartyIban: GIRO })]);
    expect(foreign.giroRows[0]!.partner).toBeNull();
    expect(foreign.savingsRows[0]!.partner).toBeNull();
  });

  test('two possible partners stay open', () => {
    const { giroRows, savingsRows } = planPair(
      [line({ cents: -500, bookingDate: '2025-03-05', counterpartyIban: TAGESGELD })],
      [
        line({ cents: 500, bookingDate: '2025-03-05', counterpartyIban: GIRO, rawText: 'EINS' }),
        line({ cents: 500, bookingDate: '2025-03-06', counterpartyIban: GIRO, rawText: 'ZWEI' }),
      ],
    );
    expect(giroRows[0]!.partner).toBeNull();
    expect(giroRows[0]!.open).toEqual(['partner']);
    expect(savingsRows.map((r) => r.partner)).toEqual([null, null]);
  });

  test('a transfer to an own account without its counterpart is marked', () => {
    const db = freshDb();
    createBankAccount(db, { name: 'Tagesgeld', iban: TAGESGELD });
    const files = [statementFile('march.pdf', [account({
      iban: GIRO,
      lines: [line({ cents: -500, rawText: 'UEBERTRAG', counterpartyIban: TAGESGELD }), line({ cents: -100, rawText: 'FREMD', counterpartyIban: FREMD, bookingDate: '2025-03-06' })],
      closingCents: -600,
    })])];
    const [own, foreign] = planStatements(db, files, choicesFor(db, files)).statements[0]!.rows;
    expect(own!.ownTransfer).toBe(true);
    expect(own!.partner).toBeNull();
    expect(own!.open).toEqual([]);
    expect(foreign!.ownTransfer).toBe(false);
  });

  test('a line of a combined booking is no transfer partner', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Girokonto');
    const bank = createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
    // Eine Buchung mit zwei Umsätzen: der Übertrag von -500 und ein Kiosk über +100.
    const tx = createTransaction(db, { date: '2025-03-05', accountId: ledger.id, text: 'Sammelbuchung', lines: [{ categoryId: null, amountCents: -400 }] });
    storeStatement(db, bank.id, [
      { line: line({ cents: -500, rawText: 'SPAREN', counterparty: 'Tagesgeld', counterpartyIban: TAGESGELD }), booking: { id: tx.id } },
      { line: line({ cents: 100, rawText: 'KIOSK', counterparty: 'Kiosk', counterpartyIban: null, bookingDate: '2025-03-06' }), booking: { id: tx.id } },
    ]);

    const files = [statementFile('savings.pdf', [account({
      iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings',
      lines: [line({ cents: 500, rawText: 'SPAREN ZURÜCK', counterparty: 'Girokonto', counterpartyIban: GIRO })],
    })])];
    const row = planStatements(db, files, choicesFor(db, files)).statements[0]!.rows[0]!;
    expect(row.partner).toBeNull();
    expect(row.partners).toEqual([]);
  });
});

describe('uniqueMatches', () => {
  test('keeps only mutual single possibilities', () => {
    const edges = new Map([
      ['a', ['x']],
      ['b', ['y', 'z']],
      ['c', ['z']],
    ]);
    expect([...uniqueMatches(edges)]).toEqual([['a', 'x']]);
  });
});
