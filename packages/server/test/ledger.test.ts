import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-ledger-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

test('books start with defaults and accept bookings', async () => {
  const app = await make();
  const id = await book(app);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json()).toEqual([{ id: 1, name: 'Haushalt', archived: false }]);
  const cats = (await req(app, 'GET', `/api/books/${id}/categories`)).json();
  const lebensmittel = cats.find((c: any) => c.name === 'Wohnen & Leben').children.find((c: any) => c.name === 'Lebensmittel').id;
  const res = await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: lebensmittel, expression: '=-30-2,83' }] } },
  ] });
  expect(res.json()).toEqual({ created: [expect.any(Number)], updated: [], deleted: [], canUndo: true, canRedo: false });
  const list = (await req(app, 'GET', `/api/books/${id}/transactions?month=2026-06`)).json();
  expect(list).toEqual([{
    id: expect.any(Number),
    date: '2026-06-03',
    dateIsEstimated: false,
    accountId: 1,
    text: 'REWE',
    note: '',
    totalCents: null,
    lines: [{
      id: expect.any(Number),
      position: 0,
      categoryId: lebensmittel,
      amountCents: -3283,
      expression: '=-30-2,83',
      linkedLineId: null,
    }],
    excelNr: null,
  }]);
  expect(cats).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Wohnen & Leben', children: expect.any(Array) })]));
  expect(cats.find((c: any) => c.name === 'Wohnen & Leben')).toEqual({
    id: expect.any(Number),
    parentId: null,
    name: 'Wohnen & Leben',
    kind: expect.any(String),
    sortOrder: expect.any(Number),
    children: expect.arrayContaining([expect.objectContaining({ name: 'Lebensmittel', parentId: expect.any(Number) })]),
  });
  expect((await req(app, 'POST', `/api/books/${id}/undo`)).json()).toMatchObject({ canUndo: false, canRedo: true });
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2026-06`)).json()).toEqual([]);
  expect((await req(app, 'POST', `/api/books/${id}/undo`)).json().error).toBe('nothing_to_undo');
});

test('maps validation and domain errors', async () => {
  const app = await make();
  const id = await book(app);
  expect((await req(app, 'GET', `/api/books/${id}/transactions`)).statusCode).toBe(400);
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2026-6`)).statusCode).toBe(400);
  const bad = await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [{ type: 'create', input: { date: '2026-06-03', accountId: 1, text: '', lines: [{ categoryId: null, expression: '=1/0' }] } }] });
  expect([bad.statusCode, bad.json().error]).toEqual([400, 'invalid_amount']);
  expect((await req(app, 'POST', `/api/books/${id}/categories`, { name: 'X', parentId: null, kind: 'foo' })).statusCode).toBe(400);
  await req(app, 'POST', `/api/books/${id}/close`);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json().error).toBe('book_not_open');
});

test('closing a book drops its undo history', async () => {
  const app = await make();
  const id = await book(app);
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [{ type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: 1 }] } }] });
  await req(app, 'POST', `/api/books/${id}/close`);
  await req(app, 'POST', `/api/books/${id}/open`, { password: null });
  expect((await req(app, 'GET', `/api/books/${id}/history`)).json()).toEqual({ canUndo: false, canRedo: false });
});

test('deleting a category drops the undo history', async () => {
  const app = await make();
  const id = await book(app);
  const cats = (await req(app, 'GET', `/api/books/${id}/categories`)).json();
  const lebensmittel = cats.find((c: any) => c.name === 'Wohnen & Leben').children.find((c: any) => c.name === 'Lebensmittel').id;
  const created = (await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: lebensmittel, amountCents: -500 }] } },
  ] })).json().created[0];
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [{ type: 'delete', id: created }] });
  expect((await req(app, 'DELETE', `/api/books/${id}/categories/${lebensmittel}`)).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/history`)).json()).toEqual({ canUndo: false, canRedo: false });
});

test('merging an account moves its bookings and removes it', async () => {
  const app = await make();
  const id = await book(app);
  const giro = (await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Giro' })).json().id;
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: giro, text: 'REWE', lines: [{ categoryId: null, amountCents: -500 }] } },
  ] });
  expect((await req(app, 'POST', `/api/books/${id}/accounts/${giro}/merge`, { targetId: 1 })).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json()).toEqual([{ id: 1, name: 'Haushalt', archived: false }]);
  const txs = (await req(app, 'GET', `/api/books/${id}/transactions?month=2026-06`)).json();
  expect(txs.map((t: any) => t.accountId)).toEqual([1]);
});

test('merging a category drops the undo history', async () => {
  const app = await make();
  const id = await book(app);
  const cats = (await req(app, 'GET', `/api/books/${id}/categories`)).json();
  const find = (parent: string, child: string) => cats.find((c: any) => c.name === parent).children.find((c: any) => c.name === child).id;
  const lebensmittel = find('Wohnen & Leben', 'Lebensmittel');
  const gehalt = find('Einnahmen', 'Gehalt');
  await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: lebensmittel, amountCents: -500 }] } },
  ] });
  expect((await req(app, 'POST', `/api/books/${id}/categories/${lebensmittel}/merge`, { targetId: gehalt })).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/history`)).json()).toEqual({ canUndo: false, canRedo: false });
});

const VALID_IBAN_LEDGER = 'DE89 3704 0044 0532 0130 00';

test('PATCH renames and archives the only bank account too', async () => {
  const app = await make();
  const id = await book(app);
  const created = await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Giro', bank: { iban: VALID_IBAN_LEDGER, institution: 'Sparkasse', kind: 'giro' } });
  expect(created.statusCode).toBe(201);
  const accountId = created.json().id;

  expect((await req(app, 'PATCH', `/api/books/${id}/accounts/${accountId}`, { name: 'Girokonto' })).statusCode).toBe(200);
  const banks = (await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json();
  expect(banks).toEqual([expect.objectContaining({ name: 'Girokonto', accountId, archived: false })]);

  expect((await req(app, 'PATCH', `/api/books/${id}/accounts/${accountId}`, { archived: true })).statusCode).toBe(200);
  const archived = (await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json();
  expect(archived).toEqual([expect.objectContaining({ accountId, archived: true })]);
});

test('POST creates account and bank account, a bad IBAN creates neither', async () => {
  const app = await make();
  const id = await book(app);
  const accountsBefore = (await req(app, 'GET', `/api/books/${id}/accounts`)).json();
  const banksBefore = (await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json();

  const bad = await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Sparen', bank: { iban: 'DE00 0000 0000 0000 0000 00', kind: 'savings' } });
  expect(bad.statusCode).toBe(400);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json()).toEqual(accountsBefore);
  expect((await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json()).toEqual(banksBefore);

  const good = await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Sparen', bank: { iban: VALID_IBAN_LEDGER, kind: 'savings' } });
  expect(good.statusCode).toBe(201);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json()).toHaveLength(accountsBefore.length + 1);
  expect((await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json()).toHaveLength(banksBefore.length + 1);
});

test('DELETE removes an unused pair, answers 409 bank_account_in_use with a balance', async () => {
  const app = await make();
  const id = await book(app);
  const used = (await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Giro', bank: { kind: 'giro' } })).json().id;
  const unused = (await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Sparen', bank: { kind: 'savings' } })).json().id;
  const usedBank = (await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json().find((b: any) => b.accountId === used).id;
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2026-06/${usedBank}`, { input: '100,00' })).statusCode).toBe(200);

  const blocked = await req(app, 'DELETE', `/api/books/${id}/accounts/${used}`);
  expect(blocked.statusCode).toBe(409);
  expect(blocked.json()).toEqual({ error: 'bank_account_in_use', message: expect.any(String) });

  expect((await req(app, 'DELETE', `/api/books/${id}/accounts/${unused}`)).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/accounts`)).json().map((a: any) => a.id)).not.toContain(unused);
});
