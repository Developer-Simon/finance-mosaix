import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { parseWorkbook } from '@mosaix/core/import';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-exports-'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

const months2026De = [
  'Januar 2026', 'Februar 2026', 'März 2026', 'April 2026', 'Mai 2026', 'Juni 2026',
  'Juli 2026', 'August 2026', 'September 2026', 'Oktober 2026', 'November 2026', 'Dezember 2026',
];

/** Legt ein Buch mit genau einer Buchung an (Konto 1, Kategorie Lebensmittel). */
async function bookWithOneBooking(date: string, amountCents: number) {
  const app = await make();
  const bookId = await book(app);
  const cats = (await req(app, 'GET', `/api/books/${bookId}/categories`)).json();
  const lebensmittel = cats.find((c: any) => c.name === 'Wohnen & Leben').children.find((c: any) => c.name === 'Lebensmittel').id;
  const res = await req(app, 'POST', `/api/books/${bookId}/transactions/batch`, { ops: [
    { type: 'create', input: { date, accountId: 1, text: 'REWE', lines: [{ categoryId: lebensmittel, amountCents }] } },
  ] });
  expect(res.statusCode).toBe(200);
  return { app, auth, bookId };
}

test('years, summary and file', async () => {
  const { app, bookId } = await bookWithOneBooking('2026-06-01', -1234);
  expect((await req(app, 'GET', `/api/books/${bookId}/exports/years`)).json())
    .toEqual({ years: [2026, 2027] });
  const summary = await req(app, 'GET', `/api/books/${bookId}/exports/2026/summary?bookings=true&lang=de`);
  expect(summary.json()).toEqual({
    fileName: 'Haushaltsbuch 2026.xlsx', year: 2026, withBookings: true, bookings: 1,
    sheets: months2026De.map((name, i) => ({ name, month: `2026-${String(i + 1).padStart(2, '0')}`, bookings: i === 5 ? 1 : 0 })),
    warnings: [{ code: 'no_opening_balance', month: null, count: 1 }],
  });
  const file = await req(app, 'GET', `/api/books/${bookId}/exports/2026/file`);
  expect(file.statusCode).toBe(200);
  expect(file.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(file.headers['content-disposition']).toBe("attachment; filename*=UTF-8''Haushaltsbuch%202026.xlsx");
  expect(file.rawPayload.subarray(0, 4)).toEqual(Buffer.from('PK\x03\x04', 'binary'));
  expect((await parseWorkbook(new Uint8Array(file.rawPayload))).sheets).toHaveLength(12);
});

test('GET preview liefert Blätter mit Spalten und Zeilen', async () => {
  const { app, bookId } = await bookWithOneBooking('2026-06-01', -1234);
  const res = await req(app, 'GET', `/api/books/${bookId}/exports/2026/preview?bookings=true&lang=de`);
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.sheets).toHaveLength(13);
  expect(body.sheets[0].columns[0]).toBe('A');
  expect(body.sheets[0].rows.length).toBeGreaterThan(0);
});

test('invalid year and unknown book', async () => {
  const { app, bookId } = await bookWithOneBooking('2026-06-01', -1);
  expect((await req(app, 'GET', `/api/books/${bookId}/exports/99999/summary`)).statusCode).toBe(400);
  const unknown = await req(app, 'GET', '/api/books/nope/exports/2026/file');
  expect(unknown.statusCode).toBe(409);
  expect(unknown.json().error).toBe('book_not_open');
});
