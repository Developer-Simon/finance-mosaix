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

const MONTH = '2025-03';
const FIXTURES = path.join(__dirname, '../../core/test/fixtures/statements/comdirect');
const upload = (app: FastifyInstance, id: string, importId: string, body: Buffer, name: string) => app.inject({
  method: 'POST', url: `/api/books/${id}/statement-imports/${importId}/files`, payload: body,
  headers: { ...auth, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
});

// Importiert den März-Auszug über die Kontoauszug-Routen; danach stehen die Umsätze als Buchungen im Buch.
async function importMarch(app: FastifyInstance, id: string) {
  const importId = (await req(app, 'POST', `/api/books/${id}/statement-imports`)).json().importId as string;
  const up = await upload(app, id, importId, fs.readFileSync(path.join(FIXTURES, 'finanzreport-2025-03-ok.pdf')), 'maerz.pdf');
  expect(up.statusCode).toBe(200);
  const proposals = (await req(app, 'GET', `/api/books/${id}/statement-imports/${importId}/accounts`)).json() as {
    iban: string; bank: object; account: number | string | null; settled: boolean;
  }[];
  const accounts: Record<string, { bank: object; account: number | string }> = {};
  for (const p of proposals) if (!p.settled) accounts[p.iban] = { bank: p.bank, account: p.account ?? 'new:Girokonto' };
  const plan = (await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json();
  const decisions: Record<string, object> = {};
  for (const row of plan.statements[0].rows) {
    decisions[row.key] = { booking: row.booking ?? 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
  }
  expect((await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/commit`, { accounts, decisions })).statusCode).toBe(200);
}

test('checks, combines, undoes and separates bookings over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  await importMarch(app, id);
  const txs = (await req(app, 'GET', `/api/books/${id}/transactions?month=${MONTH}`)).json();
  const [first, second] = txs.filter((t: any) => t.accountId === txs[0].accountId).slice(0, 2);
  const ids = [first.id, second.id];

  const check = (await req(app, 'POST', `/api/books/${id}/transactions/combine-check`, { ids })).json();
  expect(check).toEqual({ combine: null, separate: 'hidden' });

  const combined = await req(app, 'POST', `/api/books/${id}/transactions/combine`, { ids });
  expect(combined.statusCode).toBe(200);
  expect(combined.json()).toMatchObject({ updated: [expect.any(Number)], deleted: [expect.any(Number)], canUndo: true, canRedo: false });
  const keep = combined.json().updated[0] as number;
  expect((await req(app, 'POST', `/api/books/${id}/transactions/combine-check`, { ids: [keep] })).json().separate).toBe('ready');

  expect((await req(app, 'POST', `/api/books/${id}/undo`)).json()).toMatchObject({ canUndo: true, canRedo: true });
  const back = (await req(app, 'GET', `/api/books/${id}/transactions?month=${MONTH}`)).json().map((t: any) => t.id);
  expect(back).toEqual(expect.arrayContaining(ids));
  expect((await req(app, 'POST', `/api/books/${id}/redo`)).json()).toMatchObject({ canUndo: true, canRedo: false });

  const separated = await req(app, 'POST', `/api/books/${id}/transactions/${keep}/separate`);
  expect(separated.statusCode).toBe(200);
  expect(separated.json().created).toHaveLength(1);
});

test('combining the same ids twice answers 404 and changes nothing', async () => {
  const app = await make();
  const id = await book(app);
  await importMarch(app, id);
  const txs = (await req(app, 'GET', `/api/books/${id}/transactions?month=${MONTH}`)).json();
  const [first, second] = txs.filter((t: any) => t.accountId === txs[0].accountId).slice(0, 2);
  const ids = [first.id, second.id];
  expect((await req(app, 'POST', `/api/books/${id}/transactions/combine`, { ids })).statusCode).toBe(200);

  const before = (await req(app, 'GET', `/api/books/${id}/transactions?month=${MONTH}`)).json();
  const history = (await req(app, 'GET', `/api/books/${id}/history`)).json();
  const again = await req(app, 'POST', `/api/books/${id}/transactions/combine`, { ids });
  expect(again.statusCode).toBe(404);
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=${MONTH}`)).json()).toEqual(before);
  expect((await req(app, 'GET', `/api/books/${id}/history`)).json()).toEqual(history);
});

test('bookings of two accounts answer 409 cannot_combine', async () => {
  const app = await make();
  const id = await book(app);
  const giro = (await req(app, 'POST', `/api/books/${id}/accounts`, { name: 'Giro' })).json().id;
  const created = (await req(app, 'POST', `/api/books/${id}/transactions/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -500 }] } },
    { type: 'create', input: { date: '2026-06-04', accountId: giro, text: 'B', lines: [{ categoryId: null, amountCents: -700 }] } },
  ] })).json().created as number[];

  const check = (await req(app, 'POST', `/api/books/${id}/transactions/combine-check`, { ids: created })).json();
  expect(check.combine).toBe('account');
  const res = await req(app, 'POST', `/api/books/${id}/transactions/combine`, { ids: created });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toEqual({ error: 'cannot_combine', message: expect.any(String) });
});

test('checks, merges, undoes and redoes a duplicate over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const base = `/api/books/${id}/transactions`;
  const ids = (await req(app, 'POST', `${base}/batch`, { ops: [
    { type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -500 }] } },
    { type: 'create', input: { date: '2026-07-01', accountId: 1, text: 'B', lines: [{ categoryId: null, amountCents: -500 }] } },
  ] })).json().created as number[];
  const [a, b] = ids as [number, number];

  const found = (await req(app, 'GET', `${base}/${a}/duplicate-candidates`)).json();
  expect(found.map((t: any) => t.id)).toContain(b);
  const check = await req(app, 'POST', `${base}/duplicate-check`, { ids: [a, b] });
  expect(check.statusCode).toBe(200);
  expect(check.json()).toMatchObject({ block: null, grouped: false, fixed: null, sides: [{ statement: false }, { statement: false }] });
  expect(check.json().sides[1].transaction.text).toBe('B');
  const choice = { ...check.json().preset, date: 1 };

  const blocked = await req(app, 'POST', `${base}/merge-duplicate`, { ids: [a, a], choice });
  expect([blocked.statusCode, blocked.json().error]).toEqual([409, 'cannot_merge']);
  expect((await req(app, 'POST', `${base}/merge-duplicate`, { ids: [a, b, a], choice })).statusCode).toBe(400);
  expect((await req(app, 'POST', `${base}/merge-duplicate`, { ids: [a, b], choice: { ...choice, date: 2 } })).statusCode).toBe(400);

  const merged = await req(app, 'POST', `${base}/merge-duplicate`, { ids: [a, b], choice });
  expect(merged.statusCode).toBe(200);
  expect(merged.json()).toMatchObject({ updated: [a], deleted: [b], canUndo: true, canRedo: false });
  const july = async () => (await req(app, 'GET', `${base}?month=2026-07`)).json().map((t: any) => t.id);
  expect(await july()).toEqual([a]);
  expect((await req(app, 'POST', `${base}/merge-duplicate`, { ids: [a, b], choice })).statusCode).toBe(404);
  await req(app, 'POST', `/api/books/${id}/undo`);
  expect(await july()).toEqual([b]);
  await req(app, 'POST', `/api/books/${id}/redo`);
  expect(await july()).toEqual([a]);
});
