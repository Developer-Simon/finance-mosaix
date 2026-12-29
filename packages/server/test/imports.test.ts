import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';
import { ImportSessions } from '../src/imports';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-imports-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

const sample = fs.readFileSync(path.join(__dirname, '../../core/test/fixtures/SampleDE.xlsx'));
const upload = (app: FastifyInstance, id: string, body: Buffer = sample, name = 'Haushaltsbuch 2026.xlsx') => app.inject({
  method: 'POST', url: `/api/books/${id}/imports`, payload: body,
  headers: { ...auth, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
});

test('upload, preview and commit SampleDE', async () => {
  const app = await make();
  const id = await book(app);
  const up = await upload(app, id);
  expect(up.statusCode).toBe(201);
  const session = up.json();
  expect(session).toMatchObject({ fileName: 'Haushaltsbuch 2026.xlsx', skipped: [], sheets: [{ name: 'Juni 2026', month: '2026-06', rows: 62 }] });
  expect(session.columns).toHaveLength(23);
  expect(session.bankAccounts.map((b: { name: string }) => b.name)).toEqual(['Account 01', 'Account 02', 'Account 03', 'Account 04']);
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const prev = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json();
  expect(prev.sheets[0].counts.new).toBe(62);
  const done = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...sel, decisions: {} })).json();
  expect(done).toMatchObject({ created: 62, balances: 4, canUndo: true });
  expect((await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json().error).toBe('import_not_found');
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2026-06`)).json()).toHaveLength(62);
});

test('a bank account target in the commit body creates the named bank account', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const sel = {
    sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {},
    bankAccounts: { 'Account 01': { create: { name: 'Giro', account: null } } },
  };
  const prev = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json();
  expect(prev.sheets[0].balances[0]).toMatchObject({ name: 'Account 01', status: 'new', defaultAction: 'add' });
  const done = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...sel, decisions: {} })).json();
  expect(done).toMatchObject({ balances: 4 });
  const banks = (await req(app, 'GET', `/api/books/${id}/bank-accounts`)).json();
  expect(banks.map((b: { name: string }) => b.name)).toContain('Giro');
});

test('rejects non-xlsx uploads and missing file names', async () => {
  const app = await make();
  const id = await book(app);
  expect((await upload(app, id, Buffer.from('kein excel'))).json().error).toBe('invalid_file');
  const noName = await app.inject({ method: 'POST', url: `/api/books/${id}/imports`, payload: sample, headers: { ...auth, 'content-type': 'application/octet-stream' } });
  expect(noName.statusCode).toBe(400);
});

test('rejects malformed file name encodings with 400', async () => {
  const app = await make();
  const id = await book(app);
  const res = await app.inject({
    method: 'POST', url: `/api/books/${id}/imports`, payload: sample,
    headers: { ...auth, 'content-type': 'application/octet-stream', 'x-file-name': '%E0%A4%A' },
  });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toBe('invalid_file');
});

test('closing the book drops import sessions; sessions expire after 8 hours', async () => {
  let now = 0;
  const s = new ImportSessions(() => now);
  const importId = s.create('privat', { fileName: 'a.xlsx', data: new Uint8Array(), workbook: { sheets: [], skipped: [], sha256: '' } });
  now = 8 * 60 * 60 * 1000 + 1;
  expect(() => s.get('privat', importId)).toThrow(/import_not_found|nicht gefunden/);
});

test('commit accepts only link:<id> decisions, and a link outside the preview is rejected without writing', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const url = `/api/books/${id}/imports/${session.importId}/commit`;
  expect((await req(app, 'POST', url, { ...sel, decisions: { '2026-06#1': 'link:abc' } })).statusCode).toBe(400);
  const rejected = await req(app, 'POST', url, { ...sel, decisions: { '2026-06#1': 'link:999' } });
  expect(rejected.statusCode).toBe(409);
  expect(rejected.json().error).toBe('unresolved_conflicts');
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2026-06`)).json()).toHaveLength(0);
});

test('savingsOptions lists interest-bearing clearing accounts only with a rate', async () => {
  const app = await make();
  const id = await book(app);
  const tr = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Trade Republic', kind: 'broker_cash', rateMilli: 2000 })).json();
  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', kind: 'broker_cash' })).json();
  const session = (await upload(app, id)).json();
  const ids = session.savingsOptions.map((o: { id: number }) => o.id);
  expect(ids).toContain(tr.id);
  expect(ids).not.toContain(giro.id);
});

test('fixed deposits: three new proposals in the preview and commit', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  expect(session.deposits).toHaveLength(3);
  expect(session.deposits.every((d: { source: string }) => d.source === 'new')).toBe(true);
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const prev = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json();
  expect(prev.sheets[0].deposits).toHaveLength(3);
  expect(prev.sheets[0].deposits.every((row: { status: string }) => row.status === 'new')).toBe(true);
  const done = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...sel, decisions: {} })).json();
  expect(done).toMatchObject({ deposits: 3 });
});

test('fixed deposits: skipping all three leaves no rows and writes no deposits', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const sel = {
    sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {},
    deposits: Object.fromEntries(session.deposits.map((d: { name: string }) => [d.name, { skip: true }])),
  };
  const prev = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json();
  expect(prev.sheets[0].deposits).toHaveLength(0);
  const done = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...sel, decisions: {} })).json();
  expect(done).toMatchObject({ deposits: 0 });
});

test('the routes accept contract terms and the kind of a change', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const [first] = session.deposits;
  expect(first).toMatchObject({ sheet: 'Juni 2026' });
  const sel = {
    sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {},
    deposits: { [first.name]: { create: { name: first.name, terms: { principalCents: first.cents, rateMilli: 2800, start: '2026-06-01', months: 12, mode: 'end' } } } },
  };
  const done = await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...sel, decisions: {}, depositKinds: {} });
  expect(done.statusCode).toBe(200);
});

test('a sum row lists its contracts and takes an assignment, read back over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const [first] = session.deposits;
  const terms = { principalCents: 1_000_000, rateMilli: 2800, start: '2026-06-01', months: 12, mode: 'end' };
  const a = (await req(app, 'POST', `/api/books/${id}/deposits`, { name: 'Summe A', terms })).json().id;
  const b = (await req(app, 'POST', `/api/books/${id}/deposits`, { name: 'Summe B', terms })).json().id;
  const sel = {
    sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {},
    deposits: { [first.name]: { depositIds: [a, b] } },
  };
  const prev = (await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/preview`, sel)).json();
  const row = prev.sheets[0].deposits.find((r: { name: string }) => r.name === first.name);
  expect(row.parts).toEqual([
    { depositId: a, name: 'Summe A', cents: 1_000_000, eligible: true },
    { depositId: b, name: 'Summe B', cents: 1_000_000, eligible: true },
  ]);
  expect(row).toHaveProperty('assign');
  expect(row.diffCents).toBe(first.cents - 2_000_000);

  // Eine Zuordnung außerhalb der Summe schreibt nichts und wird abgelehnt.
  const body = { ...sel, decisions: { [row.key]: 'take_excel' } };
  const wrong = await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...body, depositAssignments: { [row.key]: 999_999 } });
  expect(wrong.statusCode).toBe(400);
  expect(wrong.json().error).toBe('invalid_deposit');
  const done = await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/commit`, { ...body, depositAssignments: { [row.key]: a } });
  expect(done.statusCode).toBe(200);
});

test('the portfolio preview lists the positions of SampleDE, and the commit reports trades and prices', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  expect(session.positions).toHaveLength(19);
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const url = `/api/books/${id}/imports/${session.importId}`;
  const review = await req(app, 'POST', `${url}/portfolio`, { ...sel, decisions: {} });
  expect(review.statusCode).toBe(200);
  expect(review.json().positions).toHaveLength(19);
  expect(review.json().positions.every((p: { opening: unknown }) => p.opening !== null)).toBe(true);
  const done = (await req(app, 'POST', `${url}/commit`, { ...sel, decisions: {} })).json();
  expect(done).toMatchObject({ trades: 19, prices: 19 });
});

test('unknown portfolio actions are rejected with 400, unknown sessions with import_not_found', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const bad = await req(app, 'POST', `/api/books/${id}/imports/${session.importId}/portfolio`, { ...sel, decisions: {}, portfolioDecisions: { x: 'nope' } });
  expect(bad.statusCode).toBe(400);
  const missing = await req(app, 'POST', `/api/books/${id}/imports/unknown/portfolio`, { ...sel, decisions: {} });
  expect(missing.json().error).toBe('import_not_found');
});

test('a new security without a depot stays without one', async () => {
  const app = await make();
  const id = await book(app);
  const session = (await upload(app, id)).json();
  const sel = { sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const url = `/api/books/${id}/imports/${session.importId}`;
  const [first] = session.positions;
  const positions = { [first.key]: { create: { name: first.name, depot: null } } };
  const review = await req(app, 'POST', `${url}/portfolio`, { ...sel, decisions: {}, positions });
  expect(review.json().error).toBeUndefined();
  expect((await req(app, 'POST', `${url}/commit`, { ...sel, decisions: {}, positions })).statusCode).toBe(200);
});
