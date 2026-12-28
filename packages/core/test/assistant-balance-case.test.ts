import { expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { Anonymizer } from '../src/assistant/anonymizer';
import { balanceCasePayload, caseStarts, loadBalanceCase } from '../src/assistant/balanceCase';
import { BalanceCaseTooLargeError, NoBalanceDifferenceError, NotFoundError } from '../src/errors';
import { createAccount } from '../src/ledger/accounts';
import { createBankAccount } from '../src/balances';
import { book, freshDb, stand } from './balance-helpers';

// Konto 1 ist das Standardkonto „Bank“ im Buch.
const BANK = 1;

const bookedUpTo = (db: Db, accountId: number, month: string): number => (db.prepare(
  `SELECT COALESCE(SUM(l.amount_cents), 0) AS c FROM transaction_lines l JOIN transactions t ON t.id = l.transaction_id
    WHERE t.account_id = ? AND substr(t.date, 1, 7) <= ?`,
).get(accountId, month) as { c: number }).c;

/** Stand so setzen, dass die Differenz des Buchungskontos im Monat `diff` ist. */
const diffTo = (db: Db, bankId: number, accountId: number, month: string, diff: number) => {
  stand(db, bankId, month, bookedUpTo(db, accountId, month) + diff);
};

const base = () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  return { db, giro };
};

/** Umsatz eines Auszugs; ohne `txId` ist er unverbucht. */
const source = (db: Db, bankId: number, row: {
  date: string; cents: number; counterparty?: string | null; operation?: string; purpose?: string; iban?: string | null;
  txId?: number | null; skipped?: number;
}) => {
  const existing = db.prepare('SELECT id FROM statements WHERE bank_account_id = ?').get(bankId) as { id: number } | undefined;
  const statementId = existing?.id ?? Number(db.prepare(
    `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at)
     VALUES (?, '2026-01-01', '2026-12-31', 0, 0, '2026-12-28T00:00:00Z')`,
  ).run(bankId).lastInsertRowid);
  const n = Math.random().toString(36).slice(2);
  db.prepare(
    `INSERT INTO statement_sources (statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
       counterparty, counterparty_iban, operation, purpose, raw_text, fingerprint, occurrence, transaction_id, skipped, transfer_source_id)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
  ).run(statementId, bankId, row.date, row.date, row.cents, row.counterparty ?? null, row.iban ?? null,
    row.operation ?? 'Lastschrift', row.purpose ?? '', row.operation ?? 'Lastschrift', n, row.txId ?? null, row.skipped ?? 0);
};

test('Mai Differenz 0, Juni +5000: der Fall beginnt im Juni, Buchung vom 27.05. ist outside, vom 23.05. fehlt', () => {
  const { db, giro } = base();
  book(db, '2026-05-27', BANK, 1000);
  book(db, '2026-05-23', BANK, 1000);
  book(db, '2026-06-15', BANK, 5000);
  diffTo(db, giro, BANK, '2026-05', 0);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  expect(c.from).toBe('2026-06');
  expect(c.bookings.find((b) => b.date === '2026-05-27')).toMatchObject({ outside: true });
  expect(c.bookings.some((b) => b.date === '2026-05-23')).toBe(false);
});

test('Differenz seit April, März 0, Mai ohne Stand: der Fall beginnt im April', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, 100);
  diffTo(db, giro, BANK, '2026-03', 0);
  diffTo(db, giro, BANK, '2026-04', 300);
  diffTo(db, giro, BANK, '2026-06', 500);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  expect(c.from).toBe('2026-04');
});

test('nie ausgeglichen: der Fall beginnt beim ersten Monat mit Stand', () => {
  const { db, giro } = base();
  book(db, '2026-03-10', BANK, 100);
  diffTo(db, giro, BANK, '2026-01', 100);
  diffTo(db, giro, BANK, '2026-03', 200);
  const c = loadBalanceCase(db, { month: '2026-03', accountId: null, from: null });
  expect(c.from).toBe('2026-01');
});

test('zwei Bankkonten an einem Buchungskonto: bankCents ist die Summe beider', () => {
  const { db, giro } = base();
  const giro2 = createBankAccount(db, { name: 'Giro 2', accountId: BANK }).id;
  book(db, '2026-06-15', BANK, 1000);
  stand(db, giro, '2026-06', 600);
  stand(db, giro2, '2026-06', 700);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: BANK, from: null });
  expect(c.months.find((m) => m.month === '2026-06')?.bankCents).toBe(1300);
});

test('vor der Aufteilung mit zwei Konten: accountId null enthält beide Konten, accountId 1 wirft NotFoundError', () => {
  const { db, giro } = base();
  const broker = createAccount(db, 'Broker').id;
  const brokerCash = createBankAccount(db, { name: 'Broker-Konto', kind: 'broker_cash', accountId: broker }).id;
  book(db, '2026-06-15', BANK, 1000);
  book(db, '2026-06-16', broker, 2000);
  stand(db, giro, '2026-06', 1500);
  stand(db, brokerCash, '2026-06', 2000);
  const all = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  expect(all.accounts.map((a) => a.id)).toEqual(expect.arrayContaining([BANK, broker]));
  expect(() => loadBalanceCase(db, { month: '2026-06', accountId: BANK, from: null })).toThrow(NotFoundError);
});

test('Differenz 0 und Stand fehlt: NoBalanceDifferenceError', () => {
  const { db, giro } = base();
  book(db, '2026-06-15', BANK, 1000);
  expect(() => loadBalanceCase(db, { month: '2026-06', accountId: null, from: null })).toThrow(NoBalanceDifferenceError);
  diffTo(db, giro, BANK, '2026-06', 0);
  expect(() => loadBalanceCase(db, { month: '2026-06', accountId: null, from: null })).toThrow(NoBalanceDifferenceError);
});

test('übersprungener und gelöschter Umsatz: unbooked mit skipped und deleted', () => {
  const { db, giro } = base();
  book(db, '2026-06-15', BANK, 1000);
  diffTo(db, giro, BANK, '2026-06', 500);
  source(db, giro, { date: '2026-06-10', cents: -300, counterparty: 'Shop', skipped: 1 });
  source(db, giro, { date: '2026-06-12', cents: -400, counterparty: 'Laden', skipped: 0 });
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  expect(c.unbooked.find((u) => u.date === '2026-06-10')?.state).toBe('skipped');
  expect(c.unbooked.find((u) => u.date === '2026-06-12')?.state).toBe('deleted');
});

test('301 Buchungen: wirft; mit späterem from nicht; caseStarts nennt je Monat die Anzahl', () => {
  const { db, giro } = base();
  diffTo(db, giro, BANK, '2026-04', 0);
  for (let i = 0; i < 301; i++) book(db, '2026-05-10', BANK, 1);
  book(db, '2026-06-15', BANK, 500);
  diffTo(db, giro, BANK, '2026-05', 100);
  diffTo(db, giro, BANK, '2026-06', 500);
  expect(() => loadBalanceCase(db, { month: '2026-06', accountId: null, from: null })).toThrow(BalanceCaseTooLargeError);
  expect(() => loadBalanceCase(db, { month: '2026-06', accountId: null, from: '2026-06' })).not.toThrow();
  expect(caseStarts(db, { month: '2026-06', accountId: null, from: null })).toEqual([
    { month: '2026-05', count: 302 },
    { month: '2026-06', count: 1 },
  ]);
});

test('Leck-Test: kein Freitext und keine Id in der Nutzlast, offen und verschleiert', () => {
  const { db, giro } = base();
  const categoryId = (db.prepare('SELECT MIN(id) AS id FROM categories').get() as { id: number }).id;
  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run('GEHEIM-categories', categoryId);
  db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run('GEHEIM-accounts', BANK);
  db.prepare('UPDATE bank_accounts SET name = ?, institution = ?, iban = ? WHERE id = ?')
    .run('GEHEIM-bank_accounts', 'GEHEIM-institution', 'GEHEIM-iban', giro);
  const manual = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, note, is_correction) VALUES (?, ?, ?, ?, 0)',
  ).run('2026-06-15', BANK, 'GEHEIM-text', 'GEHEIM-note').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents) VALUES (?, 0, ?, 1000)')
    .run(manual, categoryId);
  const excel = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, note, is_correction) VALUES (?, ?, ?, ?, 0)',
  ).run('2026-06-16', BANK, 'GEHEIM-excel', '').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, 2000)').run(excel);
  db.prepare(
    `INSERT INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at)
     VALUES (?, 'GEHEIM-file_name', 'GEHEIM-sheet', '2026-06', 1, '2026-06-30', '2026-06-30T00:00:00Z')`,
  ).run(excel);
  source(db, giro, {
    date: '2026-06-17', cents: -700, counterparty: 'GEHEIM-counterparty', operation: 'GEHEIM-operation',
    purpose: 'GEHEIM-purpose', iban: 'GEHEIM-iban', txId: manual,
  });
  source(db, giro, {
    date: '2026-06-18', cents: -900, counterparty: 'GEHEIM-unbooked', operation: 'GEHEIM-op2',
    purpose: 'GEHEIM-purpose2', iban: 'GEHEIM-iban2',
  });
  diffTo(db, giro, BANK, '2026-06', 500);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  for (const obscure of [false, true]) {
    const payload = balanceCasePayload(c, new Anonymizer(() => 0), obscure);
    expect(payload).not.toContain('GEHEIM');
    expect(payload).not.toMatch(/"id"/);
  }
});

test('ein späterer Beginn als der Zielmonat ergibt einen Fall im Zielmonat', () => {
  const { db, giro } = base();
  book(db, '2026-06-15', BANK, 1000);
  diffTo(db, giro, BANK, '2026-06', 500);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: '2026-07' });
  expect(c.from).toBe('2026-06');
  expect(c.months.map((m) => m.month)).toEqual(['2026-06']);
});

test('verschleiert: je Monat gilt bank − booked = difference', () => {
  const { db, giro } = base();
  book(db, '2026-05-10', BANK, 2000);
  book(db, '2026-06-15', BANK, 5000);
  diffTo(db, giro, BANK, '2026-05', 0);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: null });
  const payload = JSON.parse(balanceCasePayload(c, new Anonymizer(() => 0), true)) as {
    months: { month: string; bank?: string; booked?: string; difference?: string }[];
  };
  const cents = (text: string) => Math.round(Number(text) * 100);
  const checked = payload.months.filter((m) => m.bank !== undefined && m.booked !== undefined && m.difference !== undefined);
  expect(checked.length).toBeGreaterThan(0);
  for (const m of checked) {
    expect(cents(m.bank!) - cents(m.booked!)).toBe(cents(m.difference!));
  }
});
