import { expect, test } from 'vitest';
import { addMemory } from '../src/assistant/memory';
import { createAccount } from '../src/ledger/accounts';
import { createCategory } from '../src/ledger/categories';
import { createTransaction } from '../src/ledger/transactions';
import { openTransactionsPayload, suggestBookings, TOOLS } from '../src/assistant/tools';
import type { AttachedRow, DataScope } from '../src/assistant/types';
import { freshDb } from './statement-helpers';

const row = (over: Partial<AttachedRow> = {}): AttachedRow => ({
  key: 'DE89370400440532013000|fp|0', counterparty: 'Testmarkt', operation: 'Lastschrift', purpose: 'Einkauf Testwoche',
  cents: -1250, date: '2031-03-04', accountName: 'Testkonto', mergedText: false, ...over,
});

const scope = (over: Partial<DataScope> = {}): DataScope => ({
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false,
  examplesMonths: 12,
  rows: 'uncategorised',
  replaceRules: false,
  memory: true,
  ...over,
});

test('payload parses and categories carry Parent > Child paths', () => {
  const db = freshDb();
  const parent = createCategory(db, { name: 'Testeltern', parentId: null });
  createCategory(db, { name: 'Testkind', parentId: parent.id });

  const payload = JSON.parse(openTransactionsPayload(db, [row()], scope()));
  expect(payload.transactions).toHaveLength(1);
  expect(payload.transactions[0].ref).toBe('u1');
  expect(payload.categories.map((c: { path: string }) => c.path)).toContain('Testeltern > Testkind');
  expect(payload.categories.map((c: { path: string }) => c.path)).not.toContain('Testeltern');
  expect(payload).not.toHaveProperty('examples');
  db.close();
});

test('main categories with children are not offered, leaf main categories are', () => {
  const db = freshDb();
  const parent = createCategory(db, { name: 'Testeltern', parentId: null });
  createCategory(db, { name: 'Testkind', parentId: parent.id });
  const alone = createCategory(db, { name: 'Testallein', parentId: null });

  const payload = JSON.parse(openTransactionsPayload(db, [row()], scope()));
  const paths = payload.categories.map((c: { path: string }) => c.path);
  expect(paths).toContain('Testeltern > Testkind');
  expect(paths).toContain('Testallein');
  expect(paths).not.toContain('Testeltern');
  expect(payload.categories.map((c: { id: number }) => c.id)).toContain(alone.id);
  expect(payload.categories.map((c: { id: number }) => c.id)).not.toContain(parent.id);
  db.close();
});

test('empty rows give empty arrays', () => {
  const db = freshDb();
  const payload = JSON.parse(openTransactionsPayload(db, [], scope()));
  expect(payload.transactions).toEqual([]);
  expect(payload.categories).toEqual([]);
  db.close();
});

test('suggestBookings returns null for bad shapes', () => {
  const db = freshDb();
  const rows = [row(), row({ key: 'zweite' })];
  const bad: unknown[] = [
    null,
    'x',
    [],
    {},
    { suggestions: 'x' },
    { suggestions: [{ ref: 1, categoryId: 2 }] },
    { suggestions: [{ ref: 'u1', text: 5 }] },
    { suggestions: [{ ref: 'u1', categoryId: '2' }] },
    { suggestions: [{ ref: 'u1', categoryId: 1.5 }] },
  ];
  for (const input of bad) expect(suggestBookings(db, rows, input), JSON.stringify(input)).toBeNull();
  db.close();
});

test('suggestBookings rejects an unknown ref and an unknown category id', () => {
  const db = freshDb();
  const rows = [row({ key: 'DE89370400440532013000|a|0' }), row({ key: 'DE89370400440532013000|b|1' })];
  const valid = createCategory(db, { name: 'Testblatt', parentId: null }).id;

  const outcome = suggestBookings(db, rows, {
    suggestions: [
      { ref: 'u1', categoryId: valid },
      { ref: 'u99', categoryId: valid },
      { ref: 'u2', categoryId: 999999 },
    ],
  });
  expect(outcome).not.toBeNull();
  expect(outcome!.accepted).toEqual([{ key: 'DE89370400440532013000|a|0', categoryId: valid }]);
  expect(outcome!.payload).not.toContain('DE89');
  const payload = JSON.parse(outcome!.payload);
  expect(payload.results).toEqual([
    { ref: 'u1', accepted: true },
    { ref: 'u99', accepted: false, reason: 'unknown_ref' },
    { ref: 'u2', accepted: false, reason: 'unknown_category' },
  ]);
  db.close();
});

test('suggestBookings rejects a main category that has subcategories', () => {
  const db = freshDb();
  const parent = createCategory(db, { name: 'Testeltern', parentId: null });
  createCategory(db, { name: 'Testkind', parentId: parent.id });
  const outcome = suggestBookings(db, [row({ key: 'DE89370400440532013000|a|0' })], {
    suggestions: [{ ref: 'u1', categoryId: parent.id }],
  });
  expect(outcome!.accepted).toEqual([]);
  expect(JSON.parse(outcome!.payload).results).toEqual([{ ref: 'u1', accepted: false, reason: 'main_category' }]);
  db.close();
});

test('the last valid suggestion for a ref wins', () => {
  const db = freshDb();
  const first = createCategory(db, { name: 'Testblatt a', parentId: null });
  const second = createCategory(db, { name: 'Testblatt b', parentId: null });
  const outcome = suggestBookings(db, [row({ key: 'DE89370400440532013000|a|0' })], {
    suggestions: [{ ref: 'u1', categoryId: first.id }, { ref: 'u1', categoryId: second.id }],
  });
  expect(outcome!.accepted).toEqual([{ key: 'DE89370400440532013000|a|0', categoryId: second.id }]);
  db.close();
});

test('TOOLS names the read, memory, suggest and balance tools', () => {
  expect(TOOLS.map((t) => [t.name, t.kind])).toEqual([
    ['get_open_transactions', 'read'],
    ['remember', 'change'],
    ['recall', 'read'],
    ['forget', 'change'],
    ['get_balance_case', 'read'],
    ['suggest_balance_fix', 'suggest'],
    ['suggest_bookings', 'suggest'],
  ]);
});

test('text, category or both are accepted, neither is empty', () => {
  const db = freshDb();
  const cat = createCategory(db, { name: 'Testblatt', parentId: null }).id;
  const rows = ['a', 'b', 'c', 'd'].map((key) => row({ key }));
  const outcome = suggestBookings(db, rows, {
    suggestions: [{ ref: 'u1', text: 'Testladen' }, { ref: 'u2', categoryId: cat }, { ref: 'u3', categoryId: cat, text: 'Testladen' }, { ref: 'u4' }],
  })!;
  expect(outcome.accepted).toStrictEqual([
    { key: 'a', text: 'Testladen' }, { key: 'b', categoryId: cat }, { key: 'c', categoryId: cat, text: 'Testladen' },
  ]);
  expect(JSON.parse(outcome.payload).results).toEqual([
    { ref: 'u1', accepted: true }, { ref: 'u2', accepted: true }, { ref: 'u3', accepted: true },
    { ref: 'u4', accepted: false, reason: 'empty' },
  ]);
  db.close();
});

test('invalid texts are rejected, 80 characters pass and the text is trimmed', () => {
  const db = freshDb();
  for (const text of ['', '   ', 'x'.repeat(81), 'zwei\nZeilen', 'zwei\u2028Zeilen', 'Test\u0007', 'Test\tladen', 'Konto •••']) {
    const outcome = suggestBookings(db, [row()], { suggestions: [{ ref: 'u1', text }] })!;
    expect(outcome.accepted, JSON.stringify(text)).toEqual([]);
    expect(JSON.parse(outcome.payload).results).toEqual([{ ref: 'u1', accepted: false, reason: 'invalid_text' }]);
  }
  const long = 'x'.repeat(80);
  const outcome = suggestBookings(db, [row({ key: 'a' })], { suggestions: [{ ref: 'u1', text: `  ${long}  ` }] })!;
  expect(outcome.accepted).toEqual([{ key: 'a', text: long }]);
  db.close();
});

test('one invalid field rejects the whole entry, the others still count', () => {
  const db = freshDb();
  const cat = createCategory(db, { name: 'Testblatt', parentId: null }).id;
  const outcome = suggestBookings(db, [row({ key: 'a' }), row({ key: 'b' }), row({ key: 'c' })], {
    suggestions: [{ ref: 'u1', categoryId: cat, text: '' }, { ref: 'u2', categoryId: 999999, text: 'Testladen' }, { ref: 'u3', text: 'Testladen' }],
  })!;
  expect(outcome.accepted).toEqual([{ key: 'c', text: 'Testladen' }]);
  db.close();
});

test('entries for the same ref in one call are merged', () => {
  const db = freshDb();
  const cat = createCategory(db, { name: 'Testblatt', parentId: null }).id;
  const outcome = suggestBookings(db, [row({ key: 'a' })], {
    suggestions: [{ ref: 'u1', categoryId: cat }, { ref: 'u1', text: 'Testladen' }],
  })!;
  expect(outcome.accepted).toEqual([{ key: 'a', categoryId: cat, text: 'Testladen' }]);
  db.close();
});

const TODAY = new Date('2026-12-22T12:00:00Z');

// Eine Buchung mit Text und Kategorie am angegebenen Datum; Auszug und Kategorie wie bei einer Umsatzzeile.
const bookingOn = (db: ReturnType<typeof freshDb>, date: string, text: string, categoryId: number): void => {
  const accountId = createAccount(db, `Testkonto ${date}`).id;
  createTransaction(db, { date, accountId, text, lines: [{ categoryId, amountCents: -1000 }] });
};

test('examples with a horizon count only bookings inside it', () => {
  const db = freshDb();
  const cat = createCategory(db, { name: 'Testkategorie', parentId: null }).id;
  bookingOn(db, '2026-09-01', 'Testhorizont alt', cat);
  bookingOn(db, '2026-10-01', 'Testhorizont neu', cat);

  const payload = JSON.parse(openTransactionsPayload(db, [row()], scope({ examples: true, examplesMonths: 3 }), TODAY));
  const texts = payload.examples.map((e: { text: string }) => e.text);
  expect(texts).toContain('Testhorizont neu');
  expect(texts).not.toContain('Testhorizont alt');
  db.close();
});

test('examples with null take all months', () => {
  const db = freshDb();
  const cat = createCategory(db, { name: 'Testkategorie', parentId: null }).id;
  bookingOn(db, '2026-09-01', 'Testhorizont alt', cat);

  const payload = JSON.parse(openTransactionsPayload(db, [row()], scope({ examples: true, examplesMonths: null }), TODAY));
  expect(payload.examples.map((e: { text: string }) => e.text)).toContain('Testhorizont alt');
  db.close();
});

test('the payload carries the notes only while memory is on', () => {
  const db = freshDb();
  addMemory(db, 'Testnotiz', TODAY);
  const on = JSON.parse(openTransactionsPayload(db, [row()], scope({ memory: true }), TODAY));
  expect(on.memory).toEqual([{ id: 1, text: 'Testnotiz' }]);
  const off = JSON.parse(openTransactionsPayload(db, [row()], scope({ memory: false }), TODAY));
  expect(off).not.toHaveProperty('memory');
  db.close();
});

