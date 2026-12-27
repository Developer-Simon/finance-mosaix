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
  expect((await req(app, 'GET', `${base}/savings/${bankAccountId}?month=2026-12`)).json()).toMatchObject({ name: 'Südbank' });
  const back = await req(app, 'POST', `${base}/savings/${bankAccountId}/to-deposit`);
  expect(back.json()).toMatchObject({ id: expect.any(Number), canUndo: true });
  expect((await req(app, 'GET', `${base}/savings/${bankAccountId}?month=2026-12`)).statusCode).toBe(404);
});
