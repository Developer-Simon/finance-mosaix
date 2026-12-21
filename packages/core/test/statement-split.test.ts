import { beforeEach, describe, expect, test } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { createTransaction, setImportSource } from '../src/ledger/transactions.ts';
import { proposeStatementAccounts, type AccountChoices } from '../src/statements/accounts.ts';
import { commitStatements } from '../src/statements/commit.ts';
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
