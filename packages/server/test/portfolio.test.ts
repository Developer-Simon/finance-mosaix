import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry, portfolioOptions, portfolioReport, securityDetail, suggestTradeBookings, searchTradeBookings } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
const S = 100_000_000;
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-portfolio-')); });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });

// Kurz nach Mitternacht Ortszeit: das lokale Datum ist der 23.12.2026. Die Uhr lässt sich verstellen.
let clock = new Date(2026, 11, 23, 0, 30);
async function setup() {
  clock = new Date(2026, 11, 23, 0, 30);
  const registry = new BookRegistry(dataDir);
  const app = await buildServer({ registry, token: TOKEN, version: '0.0.0-test', now: () => clock.getTime() });
  const id: string = (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;
  return { app, registry, id, base: `/api/books/${id}` };
}

/** Kauf von 10 Stück Alpha bei Depot Broker, Verkauf von 4 Stück am 5. März. */
async function seed(app: FastifyInstance, base: string) {
  const buy = (await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'buy', security: { create: { name: 'Alpha', isin: 'DE0005190003', symbol: 'ALP' } }, depot: { create: { name: 'Broker' } },
    date: '2026-01-05', quantity: 10 * S, amountCents: 100_500, feeCents: 500, priceMicro: 100_000_000, split: null,
  })).json();
  const sell = (await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'sell', security: { id: buy.securityId }, depot: { id: 1 },
    date: '2026-03-05', quantity: 4 * S, amountCents: 48_000, feeCents: 0, priceMicro: 120_000_000, split: null,
  })).json();
  return { buy, sell };
}

test('every read route returns all fields of the core', async () => {
  const { app, registry, base, id } = await setup();
  const { buy, sell } = await seed(app, base);
  await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'dividend', security: { id: buy.securityId }, depot: { id: 1 },
    date: '2026-06-15', quantity: 0, amountCents: 7_00, feeCents: 0, priceMicro: null, split: null,
  });
  await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'split', security: { id: buy.securityId }, depot: null,
    date: '2026-07-01', quantity: 0, amountCents: null, feeCents: 0, priceMicro: null, split: { new: 2, old: 1 },
  });
  expect((await req(app, 'PUT', `${base}/portfolio/securities/${buy.securityId}/prices/2026-12`, { input: '=60,25*2' })).statusCode).toBe(200);
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-03-05', accountId: 1, text: 'Verkauf Alpha', lines: [{ categoryId: null, amountCents: 48_000 }] } }] })).json().created[0];
  expect((await req(app, 'PUT', `${base}/portfolio/trades/${sell.id}/link`, { transactionId: tx })).statusCode).toBe(200);

  const db = registry.get(id).db;
  const { today, ...report } = (await req(app, 'GET', `${base}/portfolio?month=2026-12`)).json();
  expect(today).toBe('2026-12-23');
  expect(report).toEqual(portfolioReport(db, { month: '2026-12', through: '2026-12' }));
  expect((await req(app, 'GET', `${base}/portfolio/options`)).json()).toEqual(portfolioOptions(db));
  expect((await req(app, 'GET', `${base}/portfolio/securities/${buy.securityId}?month=2026-12`)).json())
    .toEqual(securityDetail(db, buy.securityId, '2026-12'));
  expect((await req(app, 'GET', `${base}/portfolio/trades/${buy.id}/candidates`)).json()).toEqual(suggestTradeBookings(db, buy.id));
  expect((await req(app, 'GET', `${base}/portfolio/trades/${buy.id}/candidates?q=Alpha`)).json()).toEqual(searchTradeBookings(db, 'Alpha'));
});

test('each change is one undo step over HTTP', async () => {
  const { app, base } = await setup();
  const created = await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'buy', security: { create: { name: 'Alpha', isin: null, symbol: null } }, depot: { create: { name: 'Broker' } },
    date: '2026-01-05', quantity: S, amountCents: 1_000, feeCents: 0, priceMicro: 1_000_000, split: null,
  });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toMatchObject({ id: 1, securityId: 1, canUndo: true, canRedo: false });
  expect((await req(app, 'POST', `${base}/undo`)).statusCode).toBe(200);
  const report = (await req(app, 'GET', `${base}/portfolio?month=2026-12`)).json();
  expect(report).toMatchObject({ months: [], positions: [], missingPrices: 0, withoutInvest: [] });
});

test('a depot is created, linked and archived', async () => {
  const { app, base } = await setup();
  expect((await req(app, 'POST', `${base}/portfolio/depots`, { name: 'Neu' })).statusCode).toBe(200);
  expect((await req(app, 'PUT', `${base}/portfolio/depots/1`, { archived: true })).statusCode).toBe(200);
  expect((await req(app, 'GET', `${base}/portfolio/options`)).json().depots)
    .toEqual([{ id: 1, name: 'Neu', bankAccountId: null, archived: true, used: false }]);
  expect((await req(app, 'PUT', `${base}/portfolio/depots/1`, {})).statusCode).toBe(400);
});

test('errors map to status codes', async () => {
  const { app, base } = await setup();
  const { buy, sell } = await seed(app, base);
  const trade = { depot: null, date: '2026-03-05', quantity: S, amountCents: 100, feeCents: 0, priceMicro: null, split: null };
  const sellBody = { kind: 'sell', security: { id: buy.securityId }, depot: { id: 1 }, date: '2026-03-05', quantity: 4 * S, amountCents: 48_000, feeCents: 0, priceMicro: null, split: null };

  // 404
  expect((await req(app, 'GET', `${base}/portfolio/securities/99?month=2026-12`)).statusCode).toBe(404);
  expect((await req(app, 'PUT', `${base}/portfolio/securities/99`, { name: 'X', isin: null, symbol: null })).statusCode).toBe(404);
  expect((await req(app, 'PUT', `${base}/portfolio/trades/99`, trade)).statusCode).toBe(404);
  expect((await req(app, 'PUT', `${base}/portfolio/depots/99`, { name: 'Neu' })).statusCode).toBe(404);

  // 409 duplicate_name
  await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'buy', security: { create: { name: 'Beta', isin: null, symbol: null } }, depot: null,
    date: '2026-01-05', quantity: S, amountCents: 1_000, feeCents: 0, priceMicro: 1_000_000, split: null,
  });
  const duplicate = await req(app, 'PUT', `${base}/portfolio/securities/2`, { name: 'Alpha', isin: null, symbol: null });
  expect(duplicate.statusCode).toBe(409);
  expect(duplicate.json()).toMatchObject({ error: 'duplicate_name' });

  // 409 oversold: ohne den Kauf ist der Verkauf am 5. März nicht gedeckt.
  const oversold = await req(app, 'DELETE', `${base}/portfolio/trades/${buy.id}`);
  expect(oversold.statusCode).toBe(409);
  expect(oversold.json()).toMatchObject({ error: 'oversold', date: '2026-03-05' });

  // 400 invalid_trade: Datum nach heute
  const future = await req(app, 'POST', `${base}/portfolio/trades`, { ...sellBody, date: '2026-12-24' });
  expect(future.statusCode).toBe(400);
  expect(future.json()).toMatchObject({ error: 'invalid_trade' });

  // 400 invalid_amount: Kurs abc
  const badPrice = await req(app, 'PUT', `${base}/portfolio/securities/${buy.securityId}/prices/2026-12`, { input: 'abc' });
  expect(badPrice.statusCode).toBe(400);
  expect(badPrice.json()).toMatchObject({ error: 'invalid_amount' });

  // 409 booking_linked: die Buchung gehört zu einem Festgeld
  const tx = (await req(app, 'POST', `${base}/transactions/batch`, { ops: [{ type: 'create', input: {
    date: '2026-03-05', accountId: 1, text: 'Verkauf Alpha', lines: [{ categoryId: null, amountCents: 48_000 }] } }] })).json().created[0];
  await req(app, 'POST', `${base}/deposits`, { name: 'Südbank', terms: { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' } });
  expect((await req(app, 'PUT', `${base}/deposits/1/links/${tx}`, { role: 'repayment' })).statusCode).toBe(200);
  const linked = await req(app, 'PUT', `${base}/portfolio/trades/${sell.id}/link`, { transactionId: tx });
  expect(linked.statusCode).toBe(409);
  expect(linked.json()).toMatchObject({ error: 'booking_linked' });

  // 400 invalid_trade: benutztes Depot lässt sich nicht löschen
  const usedDepot = await req(app, 'DELETE', `${base}/portfolio/depots/1`);
  expect(usedDepot.statusCode).toBe(400);
  expect(usedDepot.json()).toMatchObject({ error: 'invalid_trade' });

  // 409 bei geschlossenem Buch
  expect((await req(app, 'POST', `${base}/close`)).statusCode).toBe(204);
  expect((await req(app, 'GET', `${base}/portfolio?month=2026-12`)).statusCode).toBe(409);
});

test('the count of missing prices follows the clock', async () => {
  const { app, base } = await setup();
  const { buy } = await seed(app, base);
  const count = async () => (await req(app, 'GET', `${base}/portfolio/missing`)).json().count;
  const price = (month: string, input: string) => req(app, 'PUT', `${base}/portfolio/securities/${buy.securityId}/prices/${month}`, { input });
  // Der Kaufkurs ist kein gespeicherter Kurs des Monats: die Position fehlt, bis ein Kurs steht.
  expect(await count()).toBe(1);
  expect((await price('2026-12', '120')).statusCode).toBe(200);
  expect(await count()).toBe(0);
  clock = new Date(2027, 0, 2, 0, 30);
  expect(await count()).toBe(1);
  expect((await price('2027-01', '120')).statusCode).toBe(200);
  expect(await count()).toBe(0);
});

test('a transfer keeps its target depot over HTTP', async () => {
  const { app, base } = await setup();
  const { buy } = await seed(app, base);
  // Zweites Depot über einen Kauf, damit es als Ziel bereitsteht.
  await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'buy', security: { id: buy.securityId }, depot: { create: { name: 'Zweit' } },
    date: '2026-02-01', quantity: S, amountCents: 1_000, feeCents: 0, priceMicro: 1_000_000, split: null,
  });
  const transfer = await req(app, 'POST', `${base}/portfolio/trades`, {
    kind: 'transfer', security: { id: buy.securityId }, depot: { id: 1 }, toDepot: { id: 2 },
    date: '2026-03-10', quantity: 2 * S, amountCents: null, feeCents: 0, priceMicro: null, split: null,
  });
  expect(transfer.statusCode).toBe(201);
  const detail = (await req(app, 'GET', `${base}/portfolio/securities/${buy.securityId}?month=2026-12`)).json();
  expect(detail.trades.find((tr: { kind: string }) => tr.kind === 'transfer')).toMatchObject({ depotId: 1, toDepotId: 2 });
});
