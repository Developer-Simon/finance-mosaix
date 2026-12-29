import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposits-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

// Kurz nach Mitternacht Ortszeit: das lokale Datum ist der 23.12.2026.
const CLOCK = { now: () => new Date(2026, 11, 23, 0, 30).getTime() };
const TERMS = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

test('create, read, change, link and undo over HTTP', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  const created = await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toEqual({ id: 1, canUndo: true, canRedo: false });
  const report = (await req(app, 'GET', `${base}/deposits?month=2026-12`)).json();
  expect(report).toMatchObject({ today: '2026-12-23', boundCents: 1_542_000, dueCents: 1_542_000 });
  expect(report.deposits[0].deposit.terms).toEqual(TERMS);
  expect((await req(app, 'GET', `${base}/deposits/due`)).json()).toEqual({ count: 1 });
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-12-16', accountId: 1, text: 'Rückzahlung', lines: [{ categoryId: null, amountCents: 1_542_000 }] } }] })).json().created[0];
  expect((await req(app, 'GET', `${base}/deposits/candidates?q=${encodeURIComponent('rück')}`)).json()).toMatchObject([{ transactionId: tx }]);
  expect((await req(app, 'GET', `${base}/deposits/1?month=2026-12`)).json().suggestions[0].candidates[0].transactionId).toBe(tx);
  expect((await req(app, 'PUT', `${base}/deposits/1/links/${tx}`, { role: 'repayment' })).statusCode).toBe(200);
  expect((await req(app, 'GET', `${base}/deposits/due`)).json()).toEqual({ count: 0 });
  await req(app, 'POST', `${base}/undo`);
  expect((await req(app, 'GET', `${base}/deposits/due`)).json()).toEqual({ count: 1 });
  expect((await req(app, 'PUT', `${base}/deposits/1/stands/2026-05`, { input: '15010' })).statusCode).toBe(200);
  expect((await req(app, 'DELETE', `${base}/deposits/1`)).json()).toMatchObject({ canUndo: true });
});

test('a deposit without terms survives serialization', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  expect((await req(app, 'PUT', `${base}/deposits/1`, { name: 'Südbank', terms: null, closedOn: null })).statusCode).toBe(200);
  const report = (await req(app, 'GET', `${base}/deposits?month=2026-12`)).json();
  // Ohne Vertragsdaten: terms und maturity sind null, nicht 0 oder ''.
  expect(report.deposits[0].deposit.terms).toBeNull();
  expect(report.deposits[0].maturity).toBeNull();
});

test('errors map to status codes', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  await req(app, 'POST', `${base}/deposits`, { name: 'Comdirect', terms: TERMS });
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-12-16', accountId: 1, text: 'Rückzahlung', lines: [{ categoryId: null, amountCents: 1_542_000 }] } }] })).json().created[0];
  // Die Buchung gehört zu Festgeld 2, damit die Fehlerfälle für Festgeld 1 greifen.
  expect((await req(app, 'PUT', `${base}/deposits/2/links/${tx}`, { role: 'repayment' })).statusCode).toBe(200);

  // 404
  expect((await req(app, 'GET', `${base}/deposits/99?month=2026-12`)).statusCode).toBe(404);
  expect((await req(app, 'PUT', `${base}/deposits/99`, { name: 'Neu', terms: null, closedOn: null })).statusCode).toBe(404);
  expect((await req(app, 'DELETE', `${base}/deposits/99`)).statusCode).toBe(404);
  // Die Buchung gehört zu Festgeld 2; Festgeld 1 kann sie nicht lösen.
  expect((await req(app, 'DELETE', `${base}/deposits/1/links/${tx}`)).statusCode).toBe(404);
  expect((await req(app, 'GET', `${base}/savings/99?month=2026-12`)).statusCode).toBe(404);

  // 409
  const duplicate = await req(app, 'POST', `${base}/deposits`, { name: 'südbank', terms: TERMS });
  expect(duplicate.statusCode).toBe(409);
  expect(duplicate.json().error).toBe('duplicate_name');
  const linked = await req(app, 'PUT', `${base}/deposits/1/links/${tx}`, { role: 'repayment' });
  expect(linked.statusCode).toBe(409);
  expect(linked.json().error).toBe('booking_linked');

  // 400
  const badAmount = await req(app, 'PUT', `${base}/deposits/1/stands/2026-05`, { input: 'abc' });
  expect(badAmount.statusCode).toBe(400);
  expect(badAmount.json().error).toBe('invalid_amount');
  expect((await req(app, 'POST', `${base}/deposits`, { name: 'Prüf', terms: { ...TERMS, months: 0 } })).statusCode).toBe(400);
  expect((await req(app, 'POST', `${base}/deposits`, { name: 'Prüf', terms: { ...TERMS, months: 361 } })).statusCode).toBe(400);
  expect((await req(app, 'POST', `${base}/deposits`, { name: 'Prüf', terms: { ...TERMS, rateMilli: -1 } })).statusCode).toBe(400);
  expect((await req(app, 'PUT', `${base}/deposits/1/stands/2026-19`, { input: '15010' })).statusCode).toBe(400);
  const badStart = await req(app, 'POST', `${base}/deposits`, { name: 'Prüf', terms: { ...TERMS, start: '2026-02-30' } });
  expect(badStart.statusCode).toBe(400);
  expect(badStart.json().error).toBe('invalid_deposit');
  expect((await req(app, 'PUT', `${base}/deposits/1/links/${tx}`, { role: 'x' })).statusCode).toBe(400);
});

test('virtual opening and conversion both ways over HTTP', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  const categories = (await req(app, 'GET', `${base}/categories`)).json();
  const leaf = (main: string, sub: string) => categories.find((c: { name: string }) => c.name === main)
    .children.find((c: { name: string }) => c.name === sub).id;
  const body = {
    date: '2025-12-15', amount: '15000', accountId: 1, text: 'Anlage Südbank',
    incomeCategoryId: leaf('Einnahmen', 'Einnahmen'), investCategoryId: leaf('Investment', 'Long-Pos'),
  };
  expect((await req(app, 'POST', `${base}/deposits/1/virtual-opening`, body)).json()).toEqual({ canUndo: true, canRedo: false });
  const detail = (await req(app, 'GET', `${base}/deposits/1?month=2026-12`)).json();
  expect(detail.bookings).toMatchObject([{ role: 'open', cents: -1_500_000 }]);
  expect((await req(app, 'POST', `${base}/deposits/1/virtual-opening`, body)).statusCode).toBe(400);
  expect((await req(app, 'POST', `${base}/deposits/1/to-savings`, { month: '2026-12' })).statusCode).toBe(400);

  await req(app, 'PUT', `${base}/deposits/1`, { name: 'Südbank', terms: null, closedOn: null });
  const toSavings = await req(app, 'POST', `${base}/deposits/1/to-savings`, { month: '2026-12' });
  expect(toSavings.statusCode).toBe(200);
  const bankAccountId = toSavings.json().id;
  expect((await req(app, 'GET', `${base}/savings/${bankAccountId}?month=2026-12`)).json()).toMatchObject({ name: 'Südbank', kind: 'savings' });
  const back = await req(app, 'POST', `${base}/savings/${bankAccountId}/to-deposit`);
  expect(back.json()).toMatchObject({ id: expect.any(Number), canUndo: true });
  expect((await req(app, 'GET', `${base}/savings/${bankAccountId}?month=2026-12`)).statusCode).toBe(404);
});

test('split a deposit over HTTP: preview, split, read back, undo', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Großbank', terms: { ...TERMS, principalCents: 2_500_000 } });
  const body = {
    month: '2026-06', keepRest: false,
    parts: [
      { name: 'Teil A', terms: { ...TERMS, principalCents: 1_000_000 } },
      { name: 'Teil B', terms: { ...TERMS, principalCents: 1_500_000 } },
    ],
  };
  const preview = await req(app, 'POST', `${base}/deposits/1/split/preview`, body);
  expect(preview.statusCode).toBe(200);
  expect(preview.json()).toMatchObject({ standCents: 2_500_000, partsCents: 2_500_000, restCents: 0, deviations: [], bookings: [] });

  const before = (await req(app, 'GET', `${base}/deposits?month=2026-06`)).json().boundCents;
  const split = await req(app, 'POST', `${base}/deposits/1/split`, body);
  expect(split.statusCode).toBe(200);
  expect(split.json()).toEqual({ ids: [2, 3], canUndo: true, canRedo: false });
  const after = (await req(app, 'GET', `${base}/deposits?month=2026-06`)).json();
  expect(after.deposits.map((d: { deposit: { name: string } }) => d.deposit.name).sort()).toEqual(['Teil A', 'Teil B']);
  expect(after.boundCents).toBe(before);

  await req(app, 'POST', `${base}/undo`);
  const restored = (await req(app, 'GET', `${base}/deposits?month=2026-06`)).json();
  expect(restored.deposits.map((d: { deposit: { name: string } }) => d.deposit.name)).toEqual(['Großbank']);
});

test('a split refuses one part and a rest mismatch; an unknown id is 404', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Großbank', terms: { ...TERMS, principalCents: 2_500_000 } });
  await req(app, 'POST', `${base}/deposits`, { name: 'Sparplan', terms: { ...TERMS, mode: 'compound', principalCents: 0, saving: { cents: 40_000, everyMonths: 1 } } });
  const parts = [
    { name: 'Teil A', terms: { ...TERMS, principalCents: 1_000_000 } },
    { name: 'Teil B', terms: { ...TERMS, principalCents: 1_500_000 } },
  ];
  expect((await req(app, 'POST', `${base}/deposits/1/split`, { month: '2026-06', keepRest: false, parts: [parts[0]] })).statusCode).toBe(400);
  // Die Vorschau prüft den Rest nicht, das Aufteilen schon.
  const mismatch = { month: '2026-06', keepRest: false, parts: [parts[0], { ...parts[1], terms: { ...TERMS, principalCents: 1_000_000 } }] };
  expect((await req(app, 'POST', `${base}/deposits/1/split/preview`, mismatch)).statusCode).toBe(200);
  const rejected = await req(app, 'POST', `${base}/deposits/1/split`, mismatch);
  expect(rejected.statusCode).toBe(400);
  expect(rejected.json().error).toBe('invalid_deposit');
  expect((await req(app, 'POST', `${base}/deposits/99/split/preview`, { month: '2026-06', keepRest: false, parts })).statusCode).toBe(404);
});

test('a savings plan splits over HTTP; a plan part keeps its rate and saving', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  const plan = { ...TERMS, mode: 'compound', principalCents: 1_000_000, months: 0, saving: { cents: 40_000, everyMonths: 1 } };
  await req(app, 'POST', `${base}/deposits`, { name: 'Sparplan', terms: plan });
  const body = {
    month: '2026-06', keepRest: true,
    parts: [
      { name: 'Teil A', terms: { ...TERMS, principalCents: 300_000 } },
      { name: 'Teil B', terms: { ...plan, principalCents: 200_000, rateMilli: 1900 } },
    ],
  };
  expect((await req(app, 'POST', `${base}/deposits/1/split/preview`, body)).statusCode).toBe(200);
  const split = await req(app, 'POST', `${base}/deposits/1/split`, body);
  expect(split.statusCode).toBe(200);
  expect(split.json().ids).toHaveLength(3);
  const deposits = (await req(app, 'GET', `${base}/deposits?month=2026-06`)).json().deposits as { deposit: { name: string; terms: unknown } }[];
  expect(deposits.find((d) => d.deposit.name === 'Teil B')!.deposit.terms).toMatchObject({ rateMilli: 1900, saving: { cents: 40_000, everyMonths: 1 } });
});

test('share a booking over HTTP: totals, candidate shares and the check flag after the amount changes', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  await req(app, 'POST', `${base}/deposits`, { name: 'Comdirect', terms: TERMS });
  const create = (text: string, amountCents: number) => req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-01-10', accountId: 1, text, lines: [{ categoryId: null, amountCents }] } }] }).then((r) => r.json().created[0] as number);
  const tx = await create('Anlage', -1_500_000);

  // Zwei Anteile, zusammen die ganze Buchung: keine Warnung.
  const both = await req(app, 'PUT', `${base}/deposits/bookings/${tx}/shares`, { shares: [
    { depositId: 1, role: 'open', cents: -1_000_000 }, { depositId: 2, role: 'open', cents: -500_000 },
  ] });
  expect(both.statusCode).toBe(200);
  expect(both.json()).toMatchObject({ canUndo: true, canRedo: false });
  expect((await req(app, 'GET', `${base}/deposits/1?month=2026-06`)).json().bookings)
    .toMatchObject([{ transactionId: tx, cents: -1_000_000, totalCents: -1_500_000, check: false }]);

  // Nur ein Teil: der offene Rest erscheint bei den Kandidaten.
  await req(app, 'PUT', `${base}/deposits/bookings/${tx}/shares`, { shares: [{ depositId: 1, role: 'open', cents: -1_000_000 }] });
  expect((await req(app, 'GET', `${base}/deposits/candidates?q=Anlage`)).json()).toMatchObject([{
    transactionId: tx, cents: -1_500_000, openCents: -500_000,
    shares: [{ depositId: 1, role: 'open', cents: -1_000_000, name: 'Südbank' }],
  }]);

  // Die Buchung ändert sich nachträglich: die Anteile passen nicht mehr, check ist gesetzt.
  const tx2 = await create('Umbuchung', -1_500_000);
  await req(app, 'PUT', `${base}/deposits/bookings/${tx2}/shares`, { shares: [
    { depositId: 1, role: 'open', cents: -1_000_000 }, { depositId: 2, role: 'open', cents: -500_000 },
  ] });
  const update = await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'update', id: tx2, input: {
    date: '2026-01-10', accountId: 1, text: 'Umbuchung', lines: [{ categoryId: null, amountCents: -1_000_000 }] } }] });
  expect(update.statusCode).toBe(200);
  expect((await req(app, 'GET', `${base}/deposits/2?month=2026-06`)).json().bookings)
    .toMatchObject([{ transactionId: tx2, cents: -500_000, totalCents: -1_000_000, check: true }]);
});

test('a suggestion over a split group carries the shares of each deposit', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Großbank', terms: { ...TERMS, principalCents: 2_500_000 } });
  const split = await req(app, 'POST', `${base}/deposits/1/split`, { month: '2026-06', keepRest: false, parts: [
    { name: 'Teil A', terms: { ...TERMS, principalCents: 1_000_000 } },
    { name: 'Teil B', terms: { ...TERMS, principalCents: 1_500_000 } },
  ] });
  const [partA] = split.json().ids;
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2025-12-15', accountId: 1, text: 'Anlage gesamt', lines: [{ categoryId: null, amountCents: -2_500_000 }] } }] })).json().created[0];
  const detail = (await req(app, 'GET', `${base}/deposits/${partA}?month=2026-06`)).json();
  expect(detail.suggestions).toHaveLength(1);
  expect(detail.suggestions[0]).toMatchObject({ role: 'open', candidates: [{ transactionId: tx, openCents: -2_500_000 }] });
  expect(detail.suggestions[0].shares).toHaveLength(2);
  expect(detail.suggestions[0].shares).toEqual(expect.arrayContaining([
    { depositId: partA, role: 'open', cents: -1_000_000 },
    { depositId: partA + 1, role: 'open', cents: -1_500_000 },
  ]));
});

test('an empty shares list removes all shares of a booking', async () => {
  const app = await make(CLOCK); const id = await book(app); const base = `/api/books/${id}`;
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: TERMS });
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-01-10', accountId: 1, text: 'Anlage', lines: [{ categoryId: null, amountCents: -1_500_000 }] } }] })).json().created[0];
  await req(app, 'PUT', `${base}/deposits/bookings/${tx}/shares`, { shares: [{ depositId: 1, role: 'open', cents: -1_500_000 }] });
  expect((await req(app, 'PUT', `${base}/deposits/bookings/${tx}/shares`, { shares: [] })).statusCode).toBe(200);
  expect((await req(app, 'GET', `${base}/deposits/1?month=2026-06`)).json().bookings).toEqual([]);
});

test('interest marks and dated rate changes over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const base = `/api/books/${id}`;
  const account = (await req(app, 'GET', `${base}/accounts`)).json()[0].id;
  const tree = (await req(app, 'GET', `${base}/categories`)).json() as { id: number; name: string; children?: { id: number; name: string }[] }[];
  const categoryId = tree.flatMap((c) => [c, ...(c.children ?? [])]).find((c) => c.name === 'Gehalt')!.id;
  const bank = (await req(app, 'POST', `${base}/bank-accounts`, { name: 'TR', kind: 'broker_cash', accountId: account })).json();
  const patched = await req(app, 'PATCH', `${base}/bank-accounts/${bank.id}`, { rateChanges: [{ from: '2026-01-01', rateMilli: 2000 }] });
  expect(patched.json().rateChanges).toEqual([{ from: '2026-01-01', rateMilli: 2000 }]);
  const ops = [{ type: 'create', input: { date: '2026-03-01', accountId: account, text: 'Gutschrift', lines: [{ categoryId, amountCents: 300 }] } }];
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops })).json().created[0];
  expect((await req(app, 'GET', `${base}/savings/${bank.id}/candidates`)).json()).toMatchObject([{ transactionId: tx }]);
  expect((await req(app, 'PUT', `${base}/transactions/${tx}/interest`, { mark: bank.id })).json()).toMatchObject({ canUndo: true });
  expect((await req(app, 'GET', `${base}/transactions/${tx}/interest`)).json()).toMatchObject({ allowed: true, mark: bank.id });
  // null heißt „automatisch“ und darf nicht zur Bankkonto-Id 0 werden.
  expect((await req(app, 'PUT', `${base}/transactions/${tx}/interest`, { mark: null })).statusCode).toBe(200);
  expect((await req(app, 'GET', `${base}/transactions/${tx}/interest`)).json()).toMatchObject({ mark: null });
  await req(app, 'PUT', `${base}/transactions/${tx}/interest`, { mark: bank.id });
  expect((await req(app, 'GET', `${base}/savings/${bank.id}?month=2026-03`)).json())
    .toMatchObject({ rateMilli: 2000, baseRateMilli: null, receivedCents: 300, excluded: [], interest: [{ bookings: [{ transactionId: tx }] }] });
});
