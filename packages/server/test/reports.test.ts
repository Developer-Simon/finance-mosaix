import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry, wealthReport } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
const S = 100_000_000;
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-reports-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

const zero = (month: string) => ({ month, incomeCents: 0, expenseCents: 0, investedCents: 0 });
const ELEVEN_BEFORE_JUNE = ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05'];

/** Buchungen im Juni 2026: Gehalt 385000 und REWE −3283 (Lebensmittel). Liefert die Kategorie-IDs. */
async function seedJune(app: FastifyInstance, id: string) {
  const cats = (await req(app, 'GET', `/api/books/${id}/categories`)).json();
  const find = (parent: string, child: string) => cats.find((c: any) => c.name === parent).children.find((c: any) => c.name === child).id;
  const gehalt = find('Einnahmen', 'Gehalt');
  const lebensmittel = find('Wohnen & Leben', 'Lebensmittel');
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'Gehalt', lines: [{ categoryId: gehalt, amountCents: 385000 }] } },
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: lebensmittel, amountCents: -3283 }] } },
  ] });
  return { gehalt, lebensmittel, wohnen: cats.find((c: any) => c.name === 'Wohnen & Leben').id };
}

test('overview returns the full report for a month', async () => {
  const app = await make();
  const id = await book(app);
  const { lebensmittel, wohnen } = await seedJune(app, id);
  const res = await req(app, 'GET', `/api/books/${id}/reports/overview?month=2026-06`);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    month: '2026-06',
    current: { incomeCents: 385000, expenseCents: 3283, investedCents: 0 },
    previous: { incomeCents: 0, expenseCents: 0, investedCents: 0 },
    months: [...ELEVEN_BEFORE_JUNE.map(zero), { month: '2026-06', incomeCents: 385000, expenseCents: 3283, investedCents: 0 }],
    breakdown: [{
      categoryId: wohnen,
      name: 'Wohnen & Leben',
      cents: 3283,
      children: [{ categoryId: lebensmittel, name: 'Lebensmittel', cents: 3283 }],
    }],
    balance: null,
  });
});

test('trend returns one point per month with filters', async () => {
  const app = await make();
  const id = await book(app);
  const { lebensmittel } = await seedJune(app, id);
  const may = { month: '2026-05', incomeCents: 0, expenseCents: 0, investedCents: 0, savedCents: 0, savingsRate: null, cumulativeSavedCents: 0 };
  const june = { month: '2026-06', incomeCents: 385000, expenseCents: 3283, investedCents: 0, savedCents: 381717, savingsRate: 381717 / 385000, cumulativeSavedCents: 381717 };

  const all = await req(app, 'GET', `/api/books/${id}/reports/trend?from=2026-05&to=2026-06`);
  expect(all.statusCode).toBe(200);
  expect(all.json()).toEqual({ points: [may, june] });

  const account = await req(app, 'GET', `/api/books/${id}/reports/trend?from=2026-05&to=2026-06&accountId=1`);
  expect(account.json()).toEqual({ points: [may, june] });

  const category = await req(app, 'GET', `/api/books/${id}/reports/trend?from=2026-05&to=2026-06&categoryId=${lebensmittel}`);
  expect(category.json()).toEqual({
    points: [
      { ...may, savingsRate: null },
      { month: '2026-06', incomeCents: 0, expenseCents: 3283, investedCents: 0, savedCents: -3283, savingsRate: null, cumulativeSavedCents: -3283 },
    ],
  });
});

test('flow returns the balanced flow', async () => {
  const app = await make();
  const id = await book(app);
  const { lebensmittel, wohnen } = await seedJune(app, id);
  const res = await req(app, 'GET', `/api/books/${id}/reports/flow?from=2026-06&to=2026-06`);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    incomeCents: 385000,
    reservesCents: 0,
    groups: [{
      categoryId: wohnen,
      name: 'Wohnen & Leben',
      cents: 3283,
      children: [{ categoryId: lebensmittel, name: 'Lebensmittel', cents: 3283 }],
    }],
    investedCents: 0,
    keptCents: 381717,
  });
});

test('rejects bad periods with 400', async () => {
  const app = await make();
  const id = await book(app);
  expect((await req(app, 'GET', `/api/books/${id}/reports/trend?from=2026-07&to=2026-06`)).json()).toEqual({
    error: 'invalid_period',
    message: expect.any(String),
  });
  expect((await req(app, 'GET', `/api/books/${id}/reports/flow?from=2026-07&to=2026-06`)).statusCode).toBe(400);
  expect((await req(app, 'GET', `/api/books/${id}/reports/overview?month=2026-13`)).statusCode).toBe(400);
  expect((await req(app, 'GET', `/api/books/${id}/reports/overview`)).statusCode).toBe(400);
});

test('needs a token and an open book', async () => {
  const app = await make();
  const id = await book(app);
  const anonymous = await app.inject({ method: 'GET', url: `/api/books/${id}/reports/overview?month=2026-06`, headers: { host: '127.0.0.1:1234' } });
  expect(anonymous.statusCode).toBe(401);
  await req(app, 'POST', `/api/books/${id}/close`);
  expect((await req(app, 'GET', `/api/books/${id}/reports/overview?month=2026-06`)).statusCode).toBe(409);
});

test('months lists where bookings are', async () => {
  const app = await make();
  const id = await book(app);
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, {
    ops: [{ type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'x', lines: [{ categoryId: null, amountCents: -1 }] } }],
  });
  const res = await req(app, 'GET', `/api/books/${id}/reports/months`);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ months: ['2026-06'] });
});

test('wealth returns points and the change, with today from the server clock', async () => {
  const app = await make({ now: () => new Date(2026, 6, 15).getTime() });
  const id = await book(app);
  await seedJune(app, id);
  const bank = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  await req(app, 'PUT', `/api/books/${id}/balances/2026-05/${bank}`, { input: '1000,00' });
  await req(app, 'PUT', `/api/books/${id}/balances/2026-06/${bank}`, { input: '4817,17' });
  const res = await req(app, 'GET', `/api/books/${id}/reports/wealth?from=2026-06&to=2026-12`);
  expect(res.statusCode).toBe(200);
  expect(res.json().points.map((p: any) => p.month)).toEqual(['2026-06', '2026-07']);
  expect(res.json().points[0]).toMatchObject({ cashCents: 481717, deltaCents: 381717, averageExpenseCents: 3283 });
  expect(res.json().points[0].items).toEqual([{ layer: 'cash', id: bank, name: 'Giro', cents: 481717, carried: null, dueSince: null }]);
  expect(res.json().change).toEqual({
    from: '2026-05', to: '2026-06', savedCents: 381717, interestCents: 0, investedCents: 0,
    transferCents: 0, priceCents: 0, newCents: 0, newNames: [], unexplainedCents: 0, totalCents: 381717,
  });
});

test('wealth rejects a reversed period and answers an empty book with no points', async () => {
  const app = await make();
  const id = await book(app);
  expect((await req(app, 'GET', `/api/books/${id}/reports/wealth?from=2026-06&to=2026-01`)).statusCode).toBe(400);
  expect((await req(app, 'GET', `/api/books/${id}/reports/wealth?from=2026-01&to=2026-06`)).json()).toEqual({
    points: [], change: null, recorded: false, hasDeposits: false, hasPortfolio: false,
  });
});

test('wealth passes every portfolio field through', async () => {
  const registry = new BookRegistry(dataDir);
  const app = await buildServer({ registry, token: TOKEN, version: '0.0.0-test', now: () => new Date(2026, 6, 15).getTime() });
  const id = await book(app);
  const base = `/api/books/${id}`;
  const bank = (await req(app, 'POST', `${base}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  await req(app, 'PUT', `${base}/balances/2026-06/${bank}`, { input: '1000,00' });
  const open = (await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'open', security: { create: { name: 'Alpha', isin: null, symbol: null } }, depot: null,
    date: '2026-06-01', quantity: 10 * S, amountCents: null, feeCents: 0, priceMicro: null, split: null,
  })).json();
  expect((await req(app, 'PUT', `${base}/portfolio/securities/${open.securityId}/prices/2026-06`, { input: '30' })).statusCode).toBe(200);

  const res = await req(app, 'GET', `${base}/reports/wealth?from=2026-06&to=2026-06`);
  expect(res.statusCode).toBe(200);
  expect(res.json().points[0]).toMatchObject({ portfolioCents: 30_000, portfolio: { positions: 1, carriedPrices: 0, unpriced: 0 } });
  expect(res.json()).toEqual(wealthReport(registry.get(id).db, { from: '2026-06', to: '2026-06' }, '2026-07-15'));
});
