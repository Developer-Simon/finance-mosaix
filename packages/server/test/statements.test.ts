import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildServer } from '../src/app';
import { AssistantHub } from '../src/assistant/hub';

const TOKEN = 'a'.repeat(64);
const HOUR = 60 * 60 * 1000;
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-statements-')); });
afterEach(() => { vi.restoreAllMocks(); });

const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

const FIXTURES = path.join(__dirname, '../../core/test/fixtures/statements/comdirect');
const pdf = (name: string) => fs.readFileSync(path.join(FIXTURES, name));
const start = async (app: FastifyInstance, id: string) => (await req(app, 'POST', `/api/books/${id}/statement-imports`)).json().importId as string;
const upload = (app: FastifyInstance, id: string, importId: string, body: Buffer, name: string) => app.inject({
  method: 'POST', url: `/api/books/${id}/statement-imports/${importId}/files`, payload: body,
  headers: { ...auth, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) },
});

// Buchungskonto je unbekannter IBAN: der Vorschlag oder ein neues Konto „Girokonto“.
async function choicesFor(app: FastifyInstance, id: string, importId: string) {
  const proposals = (await req(app, 'GET', `/api/books/${id}/statement-imports/${importId}/accounts`)).json() as {
    iban: string; bank: object; account: number | string | null; settled: boolean;
  }[];
  const accounts: Record<string, { bank: object; account: number | string }> = {};
  for (const p of proposals) {
    if (!p.settled) accounts[p.iban] = { bank: p.bank, account: p.account ?? 'new:Girokonto' };
  }
  return accounts;
}

test('upload, map, preview, commit and undo over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const up = await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  expect(up.statusCode).toBe(200);
  expect(up.json()).toMatchObject({ fileName: 'maerz.pdf', accepted: true, rejection: null });
  const accounts = await choicesFor(app, id, importId);
  const prev = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts });
  expect(prev.statusCode, prev.body).toBe(200);
  const plan = prev.json();
  // Ein Auszug mit zwei Konten: je Konto ein Abgleich.
  expect(plan.statements).toHaveLength(2);
  const decisions: Record<string, object> = {};
  for (const row of plan.statements[0].rows) {
    decisions[row.key] = { booking: row.booking ?? 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
  }
  const done = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/commit`, { accounts, decisions });
  expect(done.statusCode).toBe(200);
  const created = done.json().created as number;
  expect(created).toBeGreaterThan(0);
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2025-03`)).json()).toHaveLength(created);
  expect((await req(app, 'POST', `/api/books/${id}/undo`)).statusCode).toBe(200);
  expect((await req(app, 'GET', `/api/books/${id}/transactions?month=2025-03`)).json()).toHaveLength(0);
});

test('preview without a kind answers 409, with a kind it works', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const accounts = await choicesFor(app, id, importId);
  // Ohne Art bleibt das neue Bankkonto offen.
  const bare = Object.fromEntries(Object.entries(accounts).map(([iban, choice]) => {
    const bank = choice.bank as { bankAccountId?: number; create?: { name: string; kind?: string } };
    return [iban, { ...choice, bank: bank.create ? { create: { name: bank.create.name } } : bank }];
  }));
  const url = `/api/books/${id}/statement-imports/${importId}/preview`;
  expect((await req(app, 'POST', url, { accounts: bare })).statusCode).toBe(409);
  expect((await req(app, 'POST', url, { accounts })).statusCode).toBe(200);
});

test('a rejected file does not stop the others', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const bad = await upload(app, id, importId, pdf('finanzreport-2025-03-balance-error.pdf'), 'fehler.pdf');
  expect(bad.statusCode).toBe(200);
  expect(bad.json()).toMatchObject({ fileName: 'fehler.pdf', accepted: false, accounts: [], rejection: { reason: 'balance_mismatch' } });
  const good = await upload(app, id, importId, pdf('finanzreport-2025-04-ok.pdf'), 'april.pdf');
  expect(good.json()).toMatchObject({ accepted: true, rejection: null });
  // Nur die angenommene Datei zählt für den Index.
  expect((await app.inject({ method: 'DELETE', url: `/api/books/${id}/statement-imports/${importId}/files/1`, headers: auth })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url: `/api/books/${id}/statement-imports/${importId}/files/0`, headers: auth })).statusCode).toBe(204);
});

test('the same file twice is one file', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const first = await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const second = await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz-kopie.pdf');
  expect(second.statusCode).toBe(200);
  expect(second.json()).toEqual(first.json());
  const accounts = await choicesFor(app, id, importId);
  const plan = (await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json();
  expect(plan.statements).toHaveLength(2);
  // Ein Index bleibt übrig, der zweite gibt es nicht.
  expect((await app.inject({ method: 'DELETE', url: `/api/books/${id}/statement-imports/${importId}/files/1`, headers: auth })).statusCode).toBe(404);
});

test('rejections and server output carry no document content', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const logs: unknown[][] = [];
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logs.push(args); });
  }
  const good = (await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf')).json();
  const iban: string = good.accounts[0].iban;
  const name: string = good.accounts[0].name;
  // Eine Ablehnung des Parsers trägt keine Salden, also auch keinen Entwurf.
  const bad = await upload(app, id, importId, pdf('finanzreport-2025-03-truncated.pdf'), 'abgeschnitten.pdf');
  const rejected = await upload(app, id, importId, Buffer.from('kein pdf'), 'text.txt');
  for (const res of [bad, rejected]) {
    expect(res.body).not.toContain(iban);
    expect(res.body).not.toContain(name);
    expect(Object.keys(res.json()).sort()).toEqual(['accepted', 'accounts', 'confirmation', 'draft', 'fileName', 'rejection']);
  }
  expect(rejected.json().rejection).toEqual({ reason: 'not_pdf', page: null, line: null });
  expect(JSON.stringify(logs)).not.toContain(iban);
  expect(JSON.stringify(logs)).not.toContain(name);
});

test('a review of seven hours still commits, nine idle hours do not', async () => {
  let now = 0;
  const app = await make({ now: () => now });
  const id = await book(app);
  const importId = await start(app, id);
  await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  now = 7 * HOUR;
  const accounts = await choicesFor(app, id, importId);
  expect((await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).statusCode).toBe(200);
  // Neun Stunden ohne Zugriff seit der letzten Anfrage.
  now = 7 * HOUR + 9 * HOUR;
  expect((await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json().error).toBe('import_not_found');
});

test('closing the book drops the statement session', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  expect((await req(app, 'POST', `/api/books/${id}/close`)).statusCode).toBe(204);
  await req(app, 'POST', `/api/books/${id}/open`, { password: null });
  expect((await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf')).json().error).toBe('import_not_found');
});

test('missing account choice 409, unknown session 404, bad body 400', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const missing = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts: {} });
  expect(missing.statusCode).toBe(409);
  expect(missing.json().error).toBe('unresolved_conflicts');
  const unknown = await req(app, 'GET', `/api/books/${id}/statement-imports/00000000-0000-0000-0000-000000000000/accounts`);
  expect(unknown.statusCode).toBe(404);
  expect(unknown.json().error).toBe('import_not_found');
  const bad = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { konto: {} });
  expect(bad.statusCode).toBe(400);
});

test('settle a balance, merge bank accounts, set the transfer category', async () => {
  const app = await make();
  const id = await book(app);
  // Das Bankkonto mit der IBAN des Auszugs existiert schon und hat einen abweichenden Stand von Hand.
  const importId = await start(app, id);
  expect((await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf')).statusCode).toBe(200);
  const proposals = (await req(app, 'GET', `/api/books/${id}/statement-imports/${importId}/accounts`)).json() as { iban: string }[];
  const iban = proposals[0]!.iban;
  const giro = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Giro', iban })).json().id as number;
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2025-03/${giro}`, { input: '1000,00' })).statusCode).toBe(200);

  // Der Import übernimmt den Auszug; der abweichende Auszugswert bleibt offen.
  const accounts = await choicesFor(app, id, importId);
  const prev = (await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json();
  const decisions: Record<string, object> = {};
  for (const row of prev.statements[0].rows) {
    decisions[row.key] = { booking: row.booking ?? 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
  }
  expect((await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/commit`, { accounts, decisions })).statusCode).toBe(200);
  const report = (await req(app, 'GET', `/api/books/${id}/balances?month=2025-03`)).json();
  const row = [...report.groups.flatMap((g: any) => g.rows), ...report.unassigned].find((r: any) => r.bankAccountId === giro);
  expect(row.statementCents).not.toBeNull();

  // Auszugswert übernehmen; danach gibt es keine offene Abweichung mehr.
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2025-03/${giro}/statement`, { take: true })).json())
    .toEqual({ canUndo: true, canRedo: false });
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2025-03/${giro}/statement`, { take: true })).json().error).toBe('not_found');

  // Zweites Bankkonto ohne Auszug: Zusammenlegen mit Backup, danach ist die Historie leer.
  const spar = (await req(app, 'POST', `/api/books/${id}/bank-accounts`, { name: 'Spar' })).json().id as number;
  expect((await req(app, 'PUT', `/api/books/${id}/balances/2025-03/${spar}`, { input: '50,00' })).statusCode).toBe(200);
  const merged = await req(app, 'POST', `/api/books/${id}/bank-accounts/${spar}/merge`, { targetId: giro });
  expect(merged.statusCode, merged.body).toBe(200);
  expect(merged.json()).toMatchObject({ id: giro });
  expect((await req(app, 'POST', `/api/books/${id}/undo`)).json().error).toBe('nothing_to_undo');

  // Übertragskategorie: nur Kategorien der Art „transfer“.
  const plain = (await req(app, 'POST', `/api/books/${id}/categories`, { name: 'Essen', parentId: null, kind: 'expense' })).json().id as number;
  const transfer = (await req(app, 'POST', `/api/books/${id}/categories`, { name: 'Umbuchung', parentId: null, kind: 'transfer' })).json().id as number;
  expect((await req(app, 'GET', `/api/books/${id}/transfer-category`)).json()).toEqual({ categoryId: null });
  expect((await req(app, 'PUT', `/api/books/${id}/transfer-category`, { categoryId: plain })).statusCode).toBe(400);
  expect((await req(app, 'PUT', `/api/books/${id}/transfer-category`, { categoryId: transfer })).json()).toEqual({ categoryId: transfer });
  expect((await req(app, 'GET', `/api/books/${id}/transfer-category`)).json()).toEqual({ categoryId: transfer });
});

test('a sum mismatch answers with a draft', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const up = await upload(app, id, importId, pdf('finanzreport-2025-03-balance-error.pdf'), 'fehler.pdf');
  expect(up.statusCode).toBe(200);
  const body = up.json();
  expect(body).toMatchObject({ fileName: 'fehler.pdf', accepted: false, accounts: [], rejection: { reason: 'balance_mismatch' } });
  expect(body.draft.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(body.draft.accounts).toHaveLength(2);
  expect(body.draft.accounts[0]).toMatchObject({ lines: expect.any(Number), openingCents: expect.any(Number), closingCents: expect.any(Number), sumCents: expect.any(Number) });
});

test('accepting a draft with corrected balances adds the file', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const draft = (await upload(app, id, importId, pdf('finanzreport-2025-03-balance-error.pdf'), 'fehler.pdf')).json().draft;
  // Endsaldo gleich Anfang plus Summe der Umsätze.
  const balances = Object.fromEntries(draft.accounts.map((a: { iban: string; openingCents: number; sumCents: number }) => [
    a.iban, { openingCents: a.openingCents, closingCents: a.openingCents + a.sumCents },
  ]));
  const url = `/api/books/${id}/statement-imports/${importId}/drafts/${draft.sha256}/accept`;
  const res = await req(app, 'POST', url, { balances });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.json()).toMatchObject({ fileName: 'fehler.pdf', accepted: true, rejection: null, draft: null });
  // Der Entwurf ist verbraucht, die Datei steht jetzt in der Sitzung.
  expect((await req(app, 'POST', url, { balances })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url: `/api/books/${id}/statement-imports/${importId}/files/0`, headers: auth })).statusCode).toBe(204);
});

test('accepting with a missing IBAN is rejected', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const draft = (await upload(app, id, importId, pdf('finanzreport-2025-03-balance-error.pdf'), 'fehler.pdf')).json().draft;
  const url = `/api/books/${id}/statement-imports/${importId}/drafts/${draft.sha256}/accept`;
  const [first] = draft.accounts;
  const missing = await req(app, 'POST', url, { balances: { [first.iban]: { openingCents: first.openingCents, closingCents: first.closingCents } } });
  expect(missing.statusCode).toBe(400);
  expect(missing.json().error).toBe('invalid_file');
  const foreign = await req(app, 'POST', url, {
    balances: { ...Object.fromEntries(draft.accounts.map((a: { iban: string; openingCents: number; closingCents: number }) => [a.iban, { openingCents: a.openingCents, closingCents: a.closingCents }])), DE00000000000000000000: { openingCents: 0, closingCents: 0 } },
  });
  expect(foreign.statusCode).toBe(400);
});

test('preview returns suggestions with their source', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const accounts = await choicesFor(app, id, importId);
  const prev = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts });
  expect(prev.statusCode, prev.body).toBe(200);
  const rows = (prev.json().statements as { rows: { text: string; party: string; suggestion: object }[] }[]).flatMap((st) => st.rows);
  // Ohne Vorlage: der Text ist die lesbare Gegenpartei, die Kategorie kommt aus einem Schlüsselwort.
  const bakery = rows.find((row) => row.text.includes('Bäckerei'))!;
  expect(bakery.party).not.toBe('');
  expect(bakery.suggestion).toMatchObject({
    text: bakery.text,
    textSource: null,
    categorySource: { kind: 'keyword', word: 'BAECKEREI' },
  });
  expect(typeof (bakery.suggestion as { categoryId: unknown }).categoryId).toBe('number');
});

// Zwei Zeilen des Girokontos ohne Übertrag, je Zeile die Entscheidung „neu“.
async function openPreview(app: FastifyInstance, id: string) {
  const importId = await start(app, id);
  await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const accounts = await choicesFor(app, id, importId);
  const plan = (await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json();
  const decisions: Record<string, object> = {};
  for (const st of plan.statements) {
    for (const row of st.rows) {
      decisions[row.key] = { booking: 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
    }
  }
  const giro = plan.statements.find((st: { name: string }) => st.name === 'Girokonto');
  const keys: string[] = giro.rows
    .filter((row: { partner: string | null; ownTransfer: boolean; open: string[] }) => row.partner === null && (!row.ownTransfer || row.open.includes('partner')))
    .slice(0, 2)
    .map((row: { key: string }) => row.key);
  return { importId, accounts, decisions, keys };
}

test('checks and commits a group over HTTP', async () => {
  const app = await make();
  const id = await book(app);
  const { importId, accounts, decisions, keys } = await openPreview(app, id);
  expect(keys).toHaveLength(2);
  const base = `/api/books/${id}/statement-imports/${importId}`;

  const check = await req(app, 'POST', `${base}/group`, { accounts, decisions, keys });
  expect(check.statusCode, check.body).toBe(200);
  expect(check.json()).toEqual({ block: null, candidates: expect.any(Array) });

  const done = await req(app, 'POST', `${base}/commit`, { accounts, decisions, groups: [{ keys, text: 'Sammelbuchung', booking: 'new' }] });
  expect(done.statusCode, done.body).toBe(200);
  const booked = (await req(app, 'GET', `/api/books/${id}/transactions?month=2025-03`)).json() as { text: string }[];
  expect(booked).toHaveLength(done.json().created);
  expect(booked.filter((t) => t.text === 'Sammelbuchung')).toHaveLength(1);
});

test('the group check keeps the assistant rows', async () => {
  const hub = new AssistantHub({ registry: new BookRegistry(dataDir), dataDir: '', launch: null, version: '0.0.0-test' });
  const releaseRows = vi.fn();
  vi.spyOn(hub, 'active').mockReturnValue({ releaseRows } as never);
  const app = await make({ assistant: hub });
  const id = await book(app);
  const { importId, accounts, decisions, keys } = await openPreview(app, id);
  // Die Vorschau gibt die Zeilen des Assistenten frei; der Gruppen-Check darf das nicht.
  expect(releaseRows).toHaveBeenCalled();
  releaseRows.mockClear();

  const check = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/group`, { accounts, decisions, keys });
  expect(check.statusCode, check.body).toBe(200);
  expect(releaseRows).not.toHaveBeenCalled();
});

test('a commit without groups still works', async () => {
  const app = await make();
  const id = await book(app);
  const { importId, accounts, decisions } = await openPreview(app, id);
  const done = await req(app, 'POST', `/api/books/${id}/statement-imports/${importId}/commit`, { accounts, decisions });
  expect(done.statusCode, done.body).toBe(200);
  expect(done.json().created).toBeGreaterThan(0);
});

test('the preview answers with group suggestions', async () => {
  const app = await make();
  const id = await book(app);
  // März: Gehalt und Miete derselben Gegenparteien als eine Sammelbuchung.
  const march = await start(app, id);
  await upload(app, id, march, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  const marchAccounts = await choicesFor(app, id, march);
  const marchPlan = (await req(app, 'POST', `/api/books/${id}/statement-imports/${march}/preview`, { accounts: marchAccounts })).json();
  const decisions: Record<string, object> = {};
  for (const st of marchPlan.statements) {
    for (const row of st.rows) decisions[row.key] = { booking: 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
  }
  const giro = marchPlan.statements.find((st: { name: string }) => st.name === 'Girokonto');
  const keys: string[] = giro.rows
    .filter((row: { counterparty: string }) => ['Beispiel GmbH', 'Beispiel Verwaltung'].includes(row.counterparty))
    .map((row: { key: string }) => row.key);
  expect(keys).toHaveLength(2);
  const done = await req(app, 'POST', `/api/books/${id}/statement-imports/${march}/commit`, {
    accounts: marchAccounts, decisions, groups: [{ keys, text: 'Sammelbuchung', booking: 'new' }],
  });
  expect(done.statusCode, done.body).toBe(200);

  // April: dieselben Gegenparteien, also ein Vorschlag mit dem Text aus März.
  const april = await start(app, id);
  await upload(app, id, april, pdf('finanzreport-2025-04-ok.pdf'), 'april.pdf');
  const prev = await req(app, 'POST', `/api/books/${id}/statement-imports/${april}/preview`, { accounts: await choicesFor(app, id, april) });
  expect(prev.statusCode, prev.body).toBe(200);
  const groups = prev.json().groups as { month: string; sourceMonth: string; text: string; sumCents: number; keys: string[] }[];
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ month: '2025-04', sourceMonth: '2025-03', text: 'Sammelbuchung', sumCents: 125000 });
  expect(groups[0]!.keys).toHaveLength(2);
});

// Einlagebestätigungen (Raisin) im selben Import wie Auszüge.
const RAISIN = path.join(__dirname, '../../core/test/fixtures/statements/raisin');
const confirmationPdf = (name: string) => fs.readFileSync(path.join(RAISIN, name));
const CONFIRMATION_BASE = (id: string, importId: string) => `/api/books/${id}/statement-imports/${importId}`;

test('confirmations go next to statements and never into the statement list', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const base = CONFIRMATION_BASE(id, importId);
  const statement = (await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf')).json();
  const first = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf')).json();
  const second = (await upload(app, id, importId, confirmationPdf('einlage-12-ok.pdf'), 'einlage-12.pdf')).json();
  expect(first).toMatchObject({ accepted: true, accounts: [], rejection: null, draft: null, confirmation: { bank: 'Beispiel Bank', principalCents: 2_500_000 } });
  expect(first.confirmation.key).toEqual(expect.any(String));
  expect(second.confirmation.key).not.toBe(first.confirmation.key);
  expect(statement.confirmation).toBeNull();

  // Der Auszug allein bestimmt Konten, Vorschau und Löschindex.
  const accounts = (await req(app, 'GET', `${base}/accounts`)).json() as { iban: string }[];
  expect(accounts.map((a) => a.iban).sort()).toEqual(statement.accounts.map((a: { iban: string }) => a.iban).sort());
  const preview = (await req(app, 'POST', `${base}/preview`, { accounts: await choicesFor(app, id, importId) })).json();
  expect(preview.statements).toHaveLength(2);

  expect((await req(app, 'DELETE', `${base}/files/0`)).statusCode).toBe(204);
  const plan = (await req(app, 'GET', `${base}/confirmations`)).json();
  expect(plan.items).toHaveLength(2);
});

test('the same confirmation twice is one entry', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const once = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'a.pdf')).json();
  const twice = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'a.pdf')).json();
  expect(twice).toEqual(once);
  expect((await req(app, 'GET', `${CONFIRMATION_BASE(id, importId)}/confirmations`)).json().items).toHaveLength(1);
});

test('one confirmation commits as a deposit and undo removes it', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const base = CONFIRMATION_BASE(id, importId);
  const up = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf')).json();
  const decisions = { [up.confirmation.key]: { as: 'new', name: 'Beispiel Bank 60 Monate', mode: 'end' } };

  const done = await req(app, 'POST', `${base}/commit`, { accounts: {}, decisions: {}, confirmations: decisions });
  expect(done.statusCode, done.body).toBe(200);
  expect(done.json()).toMatchObject({ deposits: 1 });
  expect(JSON.stringify((await req(app, 'GET', `/api/books/${id}/deposits?month=2025-12`)).json())).toContain('Beispiel Bank 60 Monate');
  expect((await req(app, 'POST', `/api/books/${id}/undo`)).statusCode).toBe(200);
  expect(JSON.stringify((await req(app, 'GET', `/api/books/${id}/deposits?month=2025-12`)).json())).not.toContain('Beispiel Bank 60 Monate');
});

test('a commit without the confirmation decisions answers 409 and writes nothing', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf');
  const done = await req(app, 'POST', `${CONFIRMATION_BASE(id, importId)}/commit`, { accounts: {}, decisions: {} });
  expect(done.statusCode).toBe(409);
  expect(JSON.stringify((await req(app, 'GET', `/api/books/${id}/deposits?month=2025-12`)).json())).not.toContain('Beispiel Bank');
});

test('check reports a differing fill, and the commit with it answers 409', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const base = CONFIRMATION_BASE(id, importId);
  const up = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf')).json();
  const key = up.confirmation.key as string;
  // Ein bestehendes Festgeld mit anderen Vertragsdaten als Ziel.
  const target = await req(app, 'POST', `/api/books/${id}/deposits`, {
    name: 'Festgeld Alt',
    terms: { principalCents: 1_000_000, rateMilli: 2000, start: '2024-01-01', months: 12, mode: 'end' },
  });
  expect(target.statusCode, target.body).toBe(201);
  const depositId = target.json().id as number;
  const decisions = { [key]: { as: 'fill', depositId, mode: 'end' } };

  const check = await req(app, 'POST', `${base}/confirmations/check`, { decisions });
  expect(check.statusCode, check.body).toBe(200);
  expect(check.json().problems).toEqual([{ key, reason: 'differs' }]);
  const done = await req(app, 'POST', `${base}/commit`, { accounts: {}, decisions: {}, confirmations: decisions });
  expect(done.statusCode).toBe(409);
});

test('a confirmation can be removed by its key, an unknown key answers 404', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const base = CONFIRMATION_BASE(id, importId);
  const up = (await upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf')).json();
  expect((await req(app, 'DELETE', `${base}/confirmations/${up.confirmation.key}`)).statusCode).toBe(204);
  expect((await req(app, 'DELETE', `${base}/confirmations/${up.confirmation.key}`)).statusCode).toBe(404);
  expect((await req(app, 'GET', `${base}/confirmations`)).json().items).toEqual([]);
});

test('statements and confirmations together count against one limit of 24 files', async () => {
  const app = await make();
  const id = await book(app);
  const importId = await start(app, id);
  const statement = await upload(app, id, importId, pdf('finanzreport-2025-03-ok.pdf'), 'maerz.pdf');
  expect(statement.statusCode).toBe(200);
  for (let i = 0; i < 23; i++) {
    const body = Buffer.concat([confirmationPdf('einlage-60-ok.pdf'), Buffer.from(String(i))]);
    await upload(app, id, importId, body, `c${i}.pdf`);
  }
  const over = await upload(app, id, importId, confirmationPdf('einlage-12-ok.pdf'), 'zuviel.pdf');
  expect(over.statusCode).toBe(400);
  expect(over.json().message).toBe('Es sind höchstens 24 Dateien je Import erlaubt.');
});

test('personal data of a confirmation reaches neither answers nor the book', async () => {
  const registry = new BookRegistry(dataDir);
  const app = await make({ registry });
  const id = await book(app);
  const importId = await start(app, id);
  const base = CONFIRMATION_BASE(id, importId);
  const seen: string[] = [];
  const track = async (promise: Promise<{ body: string; json: () => unknown }>) => {
    const res = await promise;
    seen.push(res.body);
    return res;
  };
  const up = (await track(upload(app, id, importId, confirmationPdf('einlage-60-ok.pdf'), 'einlage-60.pdf'))).json() as { confirmation: { key: string } };
  await track(req(app, 'GET', `${base}/confirmations`));
  const decisions = { [up.confirmation.key]: { as: 'new', name: 'Beispiel Bank 60 Monate', mode: 'end' } };
  await track(req(app, 'POST', `${base}/confirmations/check`, { decisions }));
  await track(req(app, 'POST', `${base}/commit`, { accounts: {}, decisions: {}, confirmations: decisions }));

  const { db } = registry.get(id);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
  const stored = tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
  for (const secret of ['Mustermann', '01.02.1980', '1980-02-01', 'BAC_', '0000024680', 'Beispielallee']) {
    expect(seen.join('\n')).not.toContain(secret);
    expect(stored).not.toContain(secret);
  }
  expect(seen.join('\n')).not.toContain('FDA_');
  expect(stored).toContain('FDA_111_222_333_444');
  expect(db.prepare('SELECT COUNT(*) AS n FROM import_files').get()).toEqual({ n: 0 });
});
