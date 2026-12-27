import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { suggestLinks } from '../src/deposits/suggest';
import type { DepositTerms } from '../src/deposits/types';
import { shareBooking } from '../src/deposits/shares';
import type { LinkSuggestion } from '../src/deposits/suggest';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };
const PAYOUT: DepositTerms = { principalCents: 500_000, rateMilli: 2400, start: '2026-02-01', months: 18, mode: 'payout' };

let db: ReturnType<typeof freshDb>;
let h: LedgerHistory;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  // Festgeld 1: END, Festgeld 2: PAYOUT, Festgeld 3: ohne Vertrag.
  h.apply([{ type: 'saveDeposit', depositId: 1, name: 'END', terms: TERMS, closedOn: null }]);
  h.apply([{ type: 'saveDeposit', depositId: 2, name: 'PAYOUT', terms: PAYOUT, closedOn: null }]);
  h.apply([{ type: 'saveDeposit', depositId: 3, name: 'OHNE', terms: null, closedOn: null }]);
});

/** Legt eine Buchung auf Konto 1 an und gibt ihre Id zurück. */
const book = (history: LedgerHistory, date: string, cents: number): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text: 'Festgeld', lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

const roles = (suggestions: LinkSuggestion[]) =>
  suggestions.map((s) => [s.role, s.date, s.candidates.map((c) => c.transactionId)]);

test('opening needs the exact amount within the window', () => {
  const hit = book(h, '2025-12-29', -1_500_000);     // 14 Tage danach
  book(h, '2025-12-30', -1_500_000);                 // zu spät
  book(h, '2025-12-15', -1_499_999);                 // falscher Betrag
  expect(roles(suggestLinks(db, 1))).toEqual([['open', '2025-12-15', [hit]]]);
});

test('repayment accepts withheld tax', () => {
  const net = book(h, '2026-12-16', 1_530_000);
  const gross = book(h, '2026-12-15', 1_542_000);
  book(h, '2026-12-16', 1_542_001);                  // mehr als Stand plus Zinsen
  book(h, '2026-12-16', 1_499_999);                  // weniger als der Stand
  book(h, '2027-01-16', 1_542_000);                  // 32 Tage danach
  expect(roles(suggestLinks(db, 1))).toEqual([['repayment', '2026-12-15', [gross, net]]]);   // nächstes Datum zuerst
});

test('paid out interest is suggested per anniversary', () => {
  // PAYOUT: 5.000,00 €, 2,4 %, Beginn 2026-02-01, 18 Monate: 120,00 € am 2027-02-01
  const hit = book(h, '2027-02-03', 7800);           // 65 %
  book(h, '2027-02-03', 7799);
  expect(roles(suggestLinks(db, 2))).toEqual([['interest', '2027-02-01', [hit]]]);
});

test('linked bookings and filled roles are left out', () => {
  const first = book(h, '2025-12-15', -1_500_000);
  book(h, '2025-12-16', -1_500_000);
  h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: first, role: 'open' }]);
  expect(suggestLinks(db, 1)).toEqual([]);
});

test('a deposit without terms has no suggestions', () => {
  expect(suggestLinks(db, 3)).toEqual([]);
});

test('an open rest with the wrong sign is not suggested', () => {
  h.apply([{ type: 'saveDeposit', depositId: 4, name: 'Zweit', terms: TERMS, closedOn: null }]);
  const tx = book(h, '2025-12-29', 3_000_000);
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: 2_500_000 }]);
  h.apply([{ type: 'update', id: tx, input: { date: '2025-12-29', accountId: 1, text: 'Festgeld', lines: [{ categoryId: null, amountCents: 1_000_000 }] } }]);
  expect(roles(suggestLinks(db, 4))).toEqual([]);
});
