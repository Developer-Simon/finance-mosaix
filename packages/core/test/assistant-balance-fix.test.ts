import { expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { Anonymizer } from '../src/assistant/anonymizer';
import { caseDiff, loadBalanceCase, type BalanceCase } from '../src/assistant/balanceCase';
import { fixIsStale, suggestBalanceFixes } from '../src/assistant/balanceFix';
import { createBankAccount } from '../src/balances';
import { mergeDuplicate, duplicateCheck } from '../src/ledger/duplicateActions';
import { LedgerHistory } from '../src/ledger/history';
import { book, freshDb, stand, total } from './balance-helpers';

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

/** Umsatz eines Auszugs ohne Buchung. */
const unbooked = (db: Db, bankId: number, date: string, cents: number, counterparty: string) => {
  const existing = db.prepare('SELECT id FROM statements WHERE bank_account_id = ?').get(bankId) as { id: number } | undefined;
  const statementId = existing?.id ?? Number(db.prepare(
    `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at)
     VALUES (?, '2026-01-01', '2026-12-31', 0, 0, '2026-12-28T00:00:00Z')`,
  ).run(bankId).lastInsertRowid);
  const n = Math.random().toString(36).slice(2);
  return Number(db.prepare(
    `INSERT INTO statement_sources (statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
       counterparty, counterparty_iban, operation, purpose, raw_text, fingerprint, occurrence, transaction_id, skipped, transfer_source_id)
     VALUES (?, ?, 0, ?, ?, ?, ?, NULL, 'Lastschrift', '', 'Lastschrift', ?, 1, NULL, 0, NULL)`,
  ).run(statementId, bankId, date, date, cents, counterparty, n).lastInsertRowid);
};

const names = () => new Anonymizer(() => 0);

const caseOf = (db: Db): BalanceCase => loadBalanceCase(db, { month: '2026-06', accountId: null, from: '2026-06' });

const countOf = (db: Db, table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

test('Dublette −5000 im Juni, Differenz +5000: afterCents 0, die Datenbank bleibt unverändert', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  book(db, '2026-06-10', BANK, -5000);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = caseOf(db);
  const txBefore = countOf(db, 'transactions');
  const srcBefore = countOf(db, 'statement_sources');
  const lineBefore = countOf(db, 'transaction_lines');
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'duplicate', refs: ['b1', 'b2'] }] });
  expect(result?.fixes[0]).toMatchObject({ kind: 'duplicate', block: null, beforeCents: 5000, afterCents: 0 });
  expect(countOf(db, 'transactions')).toBe(txBefore);
  expect(countOf(db, 'statement_sources')).toBe(srcBefore);
  expect(countOf(db, 'transaction_lines')).toBe(lineBefore);
  expect(caseDiff(db, '2026-06', null)).toBe(5000);
});

test('Dublette im Mai, Eröffnung im Juni: afterCents entspricht dem echten Zusammenführen', () => {
  const { db, giro } = base();
  total(db, '2026-06', 1000, BANK);
  book(db, '2026-05-10', BANK, -5000);
  book(db, '2026-05-10', BANK, -5000);
  diffTo(db, giro, BANK, '2026-05', 0);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = loadBalanceCase(db, { month: '2026-06', accountId: null, from: '2026-05' });
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'duplicate', refs: ['b1', 'b2'] }] });
  expect(result?.fixes).toHaveLength(1);
  const after = result?.fixes[0]?.afterCents;
  expect(after).not.toBeNull();
  const ids = (db.prepare('SELECT id FROM transactions WHERE date = ? ORDER BY id').all('2026-05-10') as { id: number }[])
    .map((r) => r.id);
  mergeDuplicate(db, new LedgerHistory(db), ids, duplicateCheck(db, ids).preset);
  expect(caseDiff(db, '2026-06', null)).toBe(after);
});

test('Korrekturbuchung als Dublette: angenommen mit block correction, afterCents null', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  book(db, '2026-06-10', BANK, -5000);
  db.prepare('UPDATE transactions SET is_correction = 1 WHERE id = (SELECT MAX(id) FROM transactions)').run();
  diffTo(db, giro, BANK, '2026-06', 5000);
  const result = suggestBalanceFixes(db, caseOf(db), names(), { fixes: [{ kind: 'duplicate', refs: ['b1', 'b2'] }] });
  expect(result?.fixes[0]).toMatchObject({ block: 'correction', afterCents: null });
});

test('fehlender Umsatz: afterCents stimmt, keine neue Buchung', () => {
  const { db, giro } = base();
  unbooked(db, giro, '2026-06-10', -300, 'Shop');
  diffTo(db, giro, BANK, '2026-06', -300);
  const c = caseOf(db);
  const txBefore = countOf(db, 'transactions');
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'missing', refs: ['s1'] }] });
  expect(result?.fixes[0]).toMatchObject({ kind: 'missing', afterCents: 0 });
  expect(result?.fixes[0]?.missing).toMatchObject({ date: '2026-06-10', cents: -300, accountId: BANK });
  expect(countOf(db, 'transactions')).toBe(txBefore);
});

test('Ablehnungsgründe: je Grund abgelehnt, gültige Nachbarn gelten', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  book(db, '2026-06-11', BANK, -5000);
  unbooked(db, giro, '2026-06-12', -100, 'Shop');
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = caseOf(db);
  const result = suggestBalanceFixes(db, c, names(), {
    fixes: [
      { kind: 'duplicate', refs: ['b1', 'b1'] },
      { kind: 'duplicate', refs: ['b1', 's1'] },
      { kind: 'duplicate', refs: ['b99', 'b1'] },
      { kind: 'edit', field: 'amount', refs: ['b1'], reason: 'x'.repeat(201) },
      { kind: 'separate', refs: ['b1'] },
      { kind: 'edit', field: 'amount', refs: ['b2'], reason: 'Betrag falsch' },
      { kind: 'duplicate', refs: ['b1', 'b2'] },
    ],
  });
  expect(result).not.toBeNull();
  expect(JSON.parse(result!.payload)).toEqual({
    results: [
      { position: 0, accepted: false, reason: 'wrong_refs' },
      { position: 1, accepted: false, reason: 'wrong_refs' },
      { position: 2, accepted: false, reason: 'unknown_ref' },
      { position: 3, accepted: false, reason: 'invalid_reason' },
      { position: 4, accepted: false, reason: 'not_possible' },
      { position: 5, accepted: true },
      { position: 6, accepted: true },
    ],
  });
  expect(result!.fixes.map((f) => f.kind)).toEqual(['edit', 'duplicate']);
  expect(result!.fixes[0]?.values).toEqual({});
});

test('falsche Form der Eingabe liefert null', () => {
  const { db } = base();
  book(db, '2026-06-10', BANK, -5000);
  diffTo(db, 1, BANK, '2026-06', 5000);
  expect(suggestBalanceFixes(db, caseOf(db), names(), { fixes: 'x' })).toBeNull();
  expect(suggestBalanceFixes(db, caseOf(db), names(), { fixes: [{ kind: 'unknown', refs: [] }] })).toBeNull();
});

test('fixIsStale: nach Betragsänderung und nach Löschen wahr, nach Textänderung falsch', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  book(db, '2026-06-11', BANK, -5000);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const fixOf = () => suggestBalanceFixes(db, caseOf(db), names(), { fixes: [{ kind: 'duplicate', refs: ['b1', 'b2'] }] })!.fixes[0]!;

  let fix = fixOf();
  expect(fixIsStale(db, fix)).toBe(false);
  db.prepare('UPDATE transactions SET text = ? WHERE id = ?').run('Neuer Text', fix.bookings[0]!.id);
  expect(fixIsStale(db, fix)).toBe(false);

  fix = fixOf();
  db.prepare('UPDATE transaction_lines SET amount_cents = -4000 WHERE transaction_id = ?').run(fix.bookings[0]!.id);
  expect(fixIsStale(db, fix)).toBe(true);

  fix = fixOf();
  new LedgerHistory(db).apply([{ type: 'delete', id: fix.bookings[1]!.id }]);
  expect(fixIsStale(db, fix)).toBe(true);
});

test('Buchung nach loadBalanceCase gelöscht: der Eintrag wird mit not_possible abgelehnt', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  book(db, '2026-06-11', BANK, -5000);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = caseOf(db);
  new LedgerHistory(db).apply([{ type: 'delete', id: c.bookings[0]!.id }]);
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'duplicate', refs: ['b1', 'b2'] }] });
  expect(JSON.parse(result!.payload)).toEqual({ results: [{ position: 0, accepted: false, reason: 'not_possible' }] });
  expect(result!.fixes).toEqual([]);
});

test('Buchung nach loadBalanceCase geändert: der Eintrag wird mit not_possible abgelehnt', () => {
  const { db, giro } = base();
  book(db, '2026-06-10', BANK, -5000);
  diffTo(db, giro, BANK, '2026-06', 5000);
  const c = caseOf(db);
  db.prepare('UPDATE transaction_lines SET amount_cents = -4000 WHERE transaction_id = ?').run(c.bookings[0]!.id);
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'edit', field: 'amount', refs: ['b1'] }] });
  expect(JSON.parse(result!.payload)).toEqual({ results: [{ position: 0, accepted: false, reason: 'not_possible' }] });
  expect(result!.fixes).toEqual([]);
});

test('Umsatz nach loadBalanceCase gebucht: fehlender Umsatz wird mit not_possible abgelehnt, ohne Buchung', () => {
  const { db, giro } = base();
  unbooked(db, giro, '2026-06-10', -300, 'Shop');
  diffTo(db, giro, BANK, '2026-06', -300);
  const c = caseOf(db);
  book(db, '2026-06-10', BANK, -300);
  db.prepare('UPDATE statement_sources SET transaction_id = (SELECT MAX(id) FROM transactions)').run();
  const txBefore = countOf(db, 'transactions');
  const result = suggestBalanceFixes(db, c, names(), { fixes: [{ kind: 'missing', refs: ['s1'] }] });
  expect(JSON.parse(result!.payload)).toEqual({ results: [{ position: 0, accepted: false, reason: 'not_possible' }] });
  expect(result!.fixes).toEqual([]);
  expect(countOf(db, 'transactions')).toBe(txBefore);
});
