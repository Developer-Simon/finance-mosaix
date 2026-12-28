import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-balances-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

const VALID_IBAN = 'DE89 3704 0044 0532 0130 00';

test('bank account CRUD', async () => {
  const app = await make();
  const id = await book(app);
  const created = await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Girokonto', iban: VALID_IBAN, institution: 'Sparkasse', kind: 'giro', accountId: 1 });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toEqual({
    id: expect.any(Number),
    name: 'Girokonto',
    iban: 'DE89370400440532013000',
    institution: 'Sparkasse',
    kind: 'giro',
    accountId: 1,
    sortOrder: expect.any(Number),
    archived: false,
    rateMilli: null, rateChanges: [],
  });
  const bankId = created.json().id;
  expect((await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json()).toEqual([created.json()]);

  const patched = await req(app, 'PATCH', `/api/books/${id}/bank-accounts/${bankId}`, { name: 'Giro', archived: true });
  expect(patched.statusCode).toBe(200);
  expect(patched.json()).toMatchObject({ id: bankId, name: 'Giro', archived: true });

  const rated = await req(app, 'PATCH', `/api/books/${id}/bank-accounts/${bankId}`, { rateMilli: 1800 });
  expect(rated.json()).toMatchObject({ rateMilli: 1800 });
  expect((await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json()[0]).toMatchObject({ rateMilli: 1800 });
  expect((await req(app, 'PATCH', `/api/books/${id}/bank-accounts/${bankId}`, { rateMilli: -1 })).statusCode).toBe(400);

  expect((await req(app, 'DELETE', `/api/books/${id}/bank-accounts/${bankId}`)).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json()).toEqual([]);
  expect((await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Zins', rateMilli: 2750 })).json()).toMatchObject({ rateMilli: 2750 });
});

test('enter balances, split, correct and undo over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const sparen = (await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Sparen' })).json().id;
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'Gehalt', lines: [{ categoryId: null, amountCents: 385000 }] } },
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: null, amountCents: -3283 }] } },
  ] });
  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  const spar = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Spar', accountId: sparen })).json().id;

  const setBalance = (bankAccountId: number, input: string) => req(app, 'PUT', `/api/books/${id}/balances/2026-06/${bankAccountId}`, { input });
  expect((await setBalance(giro, '3817,17')).json()).toEqual({ canUndo: true, canRedo: false });
  expect((await setBalance(spar, '1000,00')).statusCode).toBe(200);

  const split = (await req(app, 'GET', `/api/books/${id}/balances/2026-06/split`)).json();
  expect(split).toMatchObject({ month: '2026-06' });
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2026-06/split`)).json()).toEqual({ canUndo: true, canRedo: false });

  // Der Kontoauszug weicht nach der Aufteilung um 18,32 Euro ab.
  expect((await setBalance(giro, '3798,85')).statusCode).toBe(200);
  const before = (await req(app, 'GET', `/api/books/${id}/balances?month=2026-06`)).json();
  expect(before.groups.find((g: any) => g.accountId === 1).diffCents).toBe(-1832);

  const correction = await req(app, 'POST', `/api/books/${id}/balances/2026-06/correction`, { accountId: 1, text: 'Korrektur Giro', categoryId: null });
  expect(correction.statusCode).toBe(200);
  const corrected = (await req(app, 'GET', `/api/books/${id}/balances?month=2026-06`)).json();
  expect(corrected.groups.find((g: any) => g.accountId === 1).diffCents).toBe(0);

  expect((await req(app, 'POST', `/api/books/${id}/undo`)).json()).toMatchObject({ canUndo: true, canRedo: true });
  const undone = (await req(app, 'GET', `/api/books/${id}/balances?month=2026-06`)).json();
  expect(undone.groups.find((g: any) => g.accountId === 1).diffCents).toBe(-1832);
});

test('errors map to status codes', async () => {
  const app = await make();
  const id = await book(app);
  const badIban = await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Falsch', iban: 'DE00 0000 0000 0000 0000 00' });
  expect([badIban.statusCode, badIban.json().error]).toEqual([400, 'invalid_iban']);

  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  const unreadable = await req(app, 'PUT', `/api/books/${id}/balances/2026-06/${giro}`, { input: 'viel' });
  expect([unreadable.statusCode, unreadable.json().error]).toEqual([400, 'invalid_amount']);

  const incomplete = await req(app, 'PUT', `/api/books/${id}/balances/2026-06/split`);
  expect([incomplete.statusCode, incomplete.json().error]).toEqual([409, 'balances_incomplete']);

  expect((await req(app, 'GET', `/api/books/${id}/balances?month=2026-13`)).statusCode).toBe(400);
});

test('the overview report carries the balance summary', async () => {
  const app = await make();
  const id = await book(app);
  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  expect((await req(app, 'GET', `/api/books/${id}/reports/overview?month=2026-06`)).json().balance).toBeNull();

  await req(app, 'PUT', `/api/books/${id}/balances/2026-06/${giro}`, { input: '0,00' });
  const overview = (await req(app, 'GET', `/api/books/${id}/reports/overview?month=2026-06`)).json();
  expect(overview.balance).toEqual({ recorded: 1, expected: 1, diffCents: 0 });
});

test('PUT order sorts all bank accounts, a missing id answers 404', async () => {
  const app = await make();
  const id = await book(app);
  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', accountId: 1 })).json().id;
  const spar = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Spar' })).json().id;

  const ordered = await req(app, 'PUT', `/api/books/${id}/bank-accounts/order`, { ids: [spar, giro] });
  expect(ordered.statusCode).toBe(200);
  expect(ordered.json().map((b: any) => b.id)).toEqual([spar, giro]);

  const missing = await req(app, 'PUT', `/api/books/${id}/bank-accounts/order`, { ids: [spar] });
  expect(missing.statusCode).toBe(404);
});
