import { beforeEach, describe, expect, test } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { createTransaction, setImportSource } from '../src/ledger/transactions.ts';
import { combineTransactions } from '../src/ledger/combineActions.ts';
import { proposeStatementAccounts, type AccountChoices } from '../src/statements/accounts.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { planStatements, type StatementRow } from '../src/statements/plan.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

const IBAN = 'DE89370400440532013000';

let db: ReturnType<typeof freshDb>;
let giro: number;
beforeEach(() => {
  db = freshDb();
  giro = createAccount(db, 'Depot').id;
});

// Excel-Buchung mit mehreren Teilzeilen.
function booking(amounts: number[], nr = 12, date = '2025-03-10'): number {
  const tx = createTransaction(db, { date, accountId: giro, text: 'Invest', lines: amounts.map((amountCents) => ({ categoryId: null, amountCents })) });
  setImportSource(db, tx.id, { fileName: 'alt.xlsx', sheetName: '03', month: date.slice(0, 7), excelNr: nr, lastImported: date });
  return tx.id;
}

function rows(amounts: number[]): StatementRow[] {
  const lines: StatementLine[] = amounts.map((cents, i) => ({
    bookingDate: '2025-03-12', valueDate: '2025-03-12', cents, counterparty: `Umsatz ${i}`, counterpartyIban: null,
    operation: 'Handel', purpose: '', rawText: `Umsatz ${i} ${cents}`,
  }));
  const files = [statementFile('a.pdf', [account({ iban: IBAN, lines })])];
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: giro };
  return planStatements(db, files, choices).statements[0]!.rows;
}

describe('Umsätze, die Teilzeilen einer Buchung sind', () => {
  test('two rows that cover a booking with sum zero are not booked again', () => {
    const tx = booking([1000, -1000]);
    const result = rows([1000, -1000]);
    for (const row of result) {
      expect(row.booking).toBe('skip');
      expect(row.open).toEqual([]);
      expect(row.containedIn).toEqual({ transactionId: tx, date: '2025-03-10', text: 'Invest', excelNr: 12 });
    }
  });

  test('a split with a total is covered the same way, other rows stay new', () => {
    booking([-3000, -2000]);
    const result = rows([-2000, -3000, -700]);
    expect(result.map((r) => r.booking)).toEqual(['skip', 'skip', 'new']);
    expect(result[2]!.containedIn).toBeNull();
  });

  test('only some lines present means nothing is claimed', () => {
    booking([1000, -1000]);
    const [row] = rows([1000]);
    expect(row!.booking).toBe('new');
    expect(row!.containedIn).toBeNull();
  });

  test('two rows for one line are ambiguous', () => {
    booking([1000, -1000]);
    expect(rows([1000, 1000, -1000]).map((r) => r.booking)).toEqual(['new', 'new', 'new']);
  });

  test('two bookings that fit the same rows are ambiguous', () => {
    booking([1000, -1000], 12);
    booking([1000, -1000], 13);
    expect(rows([1000, -1000]).map((r) => r.booking)).toEqual(['new', 'new']);
  });

  test('a row that matches a whole booking is linked first', () => {
    booking([1000, -1000]);
    const single = createTransaction(db, { date: '2025-03-11', accountId: giro, text: 'Einzeln', lines: [{ categoryId: null, amountCents: 1000 }] });
    const result = rows([1000, -1000]);
    expect(result[0]!.booking).toEqual({ link: single.id });
    expect(result[1]!.booking).toBe('new');
  });

  test('committing covered rows adds no booking and remembers them as skipped', () => {
    booking([1000, -1000]);
    const lines: StatementLine[] = [1000, -1000].map((cents, i) => ({
      bookingDate: '2025-03-12', valueDate: '2025-03-12', cents, counterparty: `Umsatz ${i}`, counterpartyIban: null,
      operation: 'Handel', purpose: '', rawText: `Umsatz ${i} ${cents}`,
    }));
    const files = [statementFile('a.pdf', [account({ iban: IBAN, lines })])];
    const choices: AccountChoices = {};
    for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: giro };

    commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions: {} });

    expect(db.prepare('SELECT count(*) AS n FROM transactions').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT skipped, transaction_id FROM statement_sources').all())
      .toEqual([{ skipped: 1, transaction_id: null }, { skipped: 1, transaction_id: null }]);
  });
});

describe('Zusammengerechnete Buchungen werden nicht doppelt gebucht', () => {
  const sumOfLines = () => (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM transaction_lines').get() as { n: number }).n;

  // Umsätze eines Auszugs im März; jede Zeile hat einen eigenen Gegenpartei-Namen, damit sie sich nicht als Dublette zeigt.
  function statementLines(amounts: number[], date = '2025-03-12', tag = 'A'): StatementLine[] {
    return amounts.map((cents, i) => ({
      bookingDate: date, valueDate: date, cents, counterparty: `Umsatz ${tag}${i}`, counterpartyIban: null,
      operation: 'Handel', purpose: '', rawText: `Umsatz ${tag}${i} ${cents}`,
    }));
  }

  function filesOf(lines: StatementLine[]) {
    const files = [statementFile('a.pdf', [account({ iban: IBAN, lines })])];
    const choices: AccountChoices = {};
    for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: giro };
    return { files, choices };
  }

  // Die Zeilen des Auszugs planen, ohne etwas zu schreiben.
  function planned(lines: StatementLine[]): StatementRow[] {
    const { files, choices } = filesOf(lines);
    return planStatements(db, files, choices).statements[0]!.rows;
  }

  // Übernimmt den Auszug; jede neue Zeile bekommt die Kategorie aus `categoryOf`.
  function commit(lines: StatementLine[], categoryOf: (cents: number) => number | null = () => null): void {
    const { files, choices } = filesOf(lines);
    const decisions: Record<string, RowDecision> = {};
    for (const row of planStatements(db, files, choices).statements.flatMap((st) => st.rows)) {
      decisions[row.key] = { categoryId: categoryOf(row.cents) };
    }
    commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions });
  }

  const category = (name: string): number => createCategory(db, { name, parentId: null, kind: 'expense' }).id;

  function manual(text: string, cents: number, categoryId: number | null = null, date = '2025-03-10'): number {
    return createTransaction(db, { date, accountId: giro, text, lines: [{ categoryId, amountCents: cents }] }).id;
  }

  test('a combined booking is not booked again by its first statement', () => {
    const a = manual('Teil A', -70000);
    const b = manual('Teil B', -25000);
    const [kept] = combineTransactions(db, new LedgerHistory(db), [a, b]).updated;

    const lines = statementLines([-70000, -25000]);
    expect(planned(lines).map((r) => r.booking)).toEqual(['skip', 'skip']);
    expect(planned(lines).map((r) => r.containedIn?.transactionId)).toEqual([kept, kept]);

    commit(lines);
    expect(sumOfLines()).toBe(-95000);
  });

  test('a combined booking of three keeps every amount known', () => {
    const a = manual('Teil A', -70000);
    const b = manual('Teil B', -25000);
    const c = manual('Teil C', -5000);
    const [first] = combineTransactions(db, new LedgerHistory(db), [a, b]).updated;
    combineTransactions(db, new LedgerHistory(db), [first!, c]);

    const rows = planned(statementLines([-70000, -25000, -5000]));
    expect(rows.map((r) => r.booking)).toEqual(['skip', 'skip', 'skip']);

    commit(statementLines([-70000, -25000, -5000]));
    expect(sumOfLines()).toBe(-100000);
  });

  test.each([
    ['same category', false],
    ['different categories', true],
  ])('the missing part of a partly linked combined booking is not booked again (%s)', (_name, differ) => {
    const food = category('Essen');
    const other = differ ? category('Haushalt') : food;
    commit(statementLines([-70000], '2025-03-12', 'E'), () => food);
    const manualId = manual('Von Hand', -25000, other);
    const [first] = db.prepare('SELECT transaction_id AS id FROM statement_sources').all() as { id: number }[];
    combineTransactions(db, new LedgerHistory(db), [first!.id, manualId]);

    const second = statementLines([-70000, -25000], '2025-03-12', 'E');
    const open = planned(second).filter((r) => r.previous === null);
    expect(open).toHaveLength(1);
    expect(open[0]!.booking).toBe('skip');

    commit(second);
    expect(sumOfLines()).toBe(-95000);
  });

  test('a booking that has all its statement lines claims nothing', () => {
    const food = category('Essen');
    commit(statementLines([-70000, -25000], '2025-03-12', 'F'), () => food);
    const ids = (db.prepare('SELECT DISTINCT transaction_id AS id FROM statement_sources ORDER BY id').all() as { id: number }[]).map((r) => r.id);
    combineTransactions(db, new LedgerHistory(db), ids);

    const [row] = planned(statementLines([-25000], '2025-03-20', 'G'));
    expect(row!.booking).toBe('new');
  });

  // Übernimmt den Auszug; Zeilen mit einer Buchung-Verknüpfung in `links` gehen als Verknüpfung ein.
  function commitLinked(lines: StatementLine[], links: Record<string, { link: number }>): void {
    const { files, choices } = filesOf(lines);
    const decisions: Record<string, RowDecision> = {};
    for (const row of planStatements(db, files, choices).statements.flatMap((st) => st.rows)) {
      decisions[row.key] = links[row.counterparty ?? ''] ? { booking: links[row.counterparty ?? '']! } : { categoryId: null };
    }
    commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions });
  }

  test('a booking linked as a whole does not cover other rows', () => {
    const id = createTransaction(db, {
      date: '2025-03-10', accountId: giro, text: 'Ganz',
      lines: [{ categoryId: null, amountCents: -3000, expression: '=-10-20' }],
    }).id;
    const lines = statementLines([-3000, -1000, -2000], '2025-03-12', 'H');
    const rows = planned(lines);
    expect(rows.map((r) => r.booking)).toEqual([{ link: id }, 'new', 'new']);

    commitLinked(lines, { 'Umsatz H0': { link: id } });
    expect(sumOfLines()).toBe(-6000);
  });

  test('an amount already skipped is not claimed again', () => {
    commit(statementLines([-4500], '2025-03-12', 'K1'));
    const manual = createTransaction(db, { date: '2025-03-10', accountId: giro, text: 'Von Hand', lines: [{ categoryId: null, amountCents: -500 }] }).id;
    const stmtTx = (db.prepare('SELECT transaction_id AS id FROM statement_sources').get() as { id: number }).id;
    combineTransactions(db, new LedgerHistory(db), [stmtTx, manual]);

    const second = statementLines([-500], '2025-03-12', 'K2');
    expect(planned(second).map((r) => r.booking)).toEqual(['skip']);
    commit(second);

    const third = statementLines([-500], '2025-03-12', 'K3');
    expect(planned(third).map((r) => r.booking)).toEqual(['new']);
    commit(third);
    expect(sumOfLines()).toBe(-5500);
  });
});
