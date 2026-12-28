import './fallback';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BookRegistry, createBankAccount, type Db } from '@mosaix/core';
import { DEFAULT_SCOPE, grantConsent } from '@mosaix/core/assistant';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildServer } from '../../src/app';
import { AssistantHub } from '../../src/assistant/hub';
import type { LaunchSpec } from '../../src/assistant/endpoint';
import { startFromEnv } from '../../src/main';

const TOKEN = 'a'.repeat(64);
const LAUNCH: LaunchSpec = { command: process.execPath, args: ['proxy.js'], env: { MOSAIX_TEST: '1' } };
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };

let dataDir: string;
let registry: BookRegistry;
let hub: AssistantHub;
let app: Awaited<ReturnType<typeof buildServer>> | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-assistant-chat-'));
  registry = new BookRegistry(dataDir);
});

afterEach(async () => {
  await hub?.stop();
  await app?.close();
  registry.closeAll();
  app = undefined;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function make(opts: { waitMs?: number; launch?: LaunchSpec | null; dir?: string; now?: () => number } = {}) {
  hub = new AssistantHub({
    registry, dataDir: opts.dir ?? dataDir, launch: opts.launch === undefined ? LAUNCH : opts.launch, version: '0.0.0-test', env: {},
  });
  app = await buildServer({
    registry, token: TOKEN, version: '0.0.0-test', assistant: hub,
    ...(opts.waitMs === undefined ? {} : { assistantWaitMs: opts.waitMs }),
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  return app;
}

function book(name: string): string {
  const id = registry.create({ name, password: null }).id;
  grantConsent(registry.get(id).db, 'mcp');
  return id;
}

/** Verbindet eine Test-Sitzung am Anschluss, damit Nachrichten angenommen werden. */
function connect(): void {
  void hub['connector'].wait({ id: Symbol('test'), clientName: 'claude-code' }, new AbortController().signal, () => {});
}

const view = (id: string, after?: number) =>
  app!.inject({ url: `/api/books/${id}/assistant${after === undefined ? '' : `?after=${after}`}`, headers: auth }).then((r) => r);

test('the first view is empty', async () => {
  await make();
  const id = registry.create({ name: 'Privat', password: null }).id;
  const res = await view(id);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    revision: hub.revision,
    status: { available: true, enabled: false, connection: { state: 'disconnected', name: null }, startCommand: null, desktop: null, model: 'haiku', cacheExpiresAt: null, keepCacheWarm: false },
    busy: false, entries: [], discardable: [], suggestions: [], scope: DEFAULT_SCOPE,
    consent: { message: false, rows: false, balances: false }, memory: [], balance: { obscure: false, active: null, namesSent: false },
  });
});

test('a remembered note shows in the chat, and forgetting it removes it from the view', async () => {
  await make();
  const id = book('Privat');
  connect();
  const conversation = hub.conversation(id);
  const messageId = conversation.send('Hallo', []);
  expect(conversation.callTool(messageId, 'remember', { text: 'Sportverein unter Freizeit > Sport' })).toMatchObject({ ok: true });

  const shown = (await view(id)).json();
  expect(shown.memory).toEqual([{ id: 1, text: 'Sportverein unter Freizeit > Sport', created: expect.any(String) }]);
  expect(shown.entries).toContainEqual({ type: 'remembered', noteId: 1, text: 'Sportverein unter Freizeit > Sport' });

  const removed = await app!.inject({ method: 'DELETE', url: `/api/books/${id}/assistant/memory/1`, headers: auth });
  expect(removed.statusCode).toBe(200);
  expect(removed.json().memory).toEqual([]);
  expect((await view(id)).json().memory).toEqual([]);

  const unknown = await app!.inject({ method: 'DELETE', url: `/api/books/${id}/assistant/memory/1`, headers: auth });
  expect(unknown.statusCode).toBe(404);
});

test('a poll with the current revision answers after a change', async () => {
  await make();
  const id = book('Privat');
  connect();
  const conversation = hub.conversation(id);
  const messageId = conversation.send('Hallo', []);
  const wait = vi.spyOn(hub, 'waitForChange');
  let done = false;
  const pending = view(id, hub.revision).then((r) => { done = true; return r; });
  await vi.waitFor(() => expect(wait).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(done).toBe(false);

  conversation.reply(messageId, 'Antwort');
  const body = (await pending).json();
  expect(body).toMatchObject({ busy: false, consent: { message: true, rows: true }, revision: hub.revision });
  expect(body.entries).toEqual([
    { type: 'user', id: messageId, text: 'Hallo' },
    { type: 'reply', messageId, text: 'Antwort', suggestionCount: 0, discarded: false },
  ]);
});

test('every entry type, suggestions and discardable ids are serialized', async () => {
  await make();
  const id = book('Privat');
  connect();
  const conversation = hub.conversation(id);
  const { db } = registry.get(id);
  const category = db.prepare("SELECT id FROM categories WHERE kind = 'expense' AND parent_id IS NOT NULL LIMIT 1").get() as { id: number };
  const row = { key: 'k1', counterparty: 'Laden', operation: '', purpose: 'Einkauf', cents: -100, date: '2026-01-02', accountName: 'Giro', mergedText: false };
  const first = conversation.send('Eins', [row]);
  const sent = conversation.callTool(first, 'get_open_transactions', {});
  expect(sent.ok).toBe(true);
  const ref = JSON.parse((sent as { payload: string }).payload).transactions[0].ref;
  conversation.callTool(first, 'suggest_bookings', { suggestions: [{ ref, categoryId: category.id }] });
  conversation.reply(first, 'Fertig');
  const second = conversation.send('Zwei', []);
  conversation.cancel();

  const body = (await view(id)).json();
  expect(body.entries).toEqual(conversation.entries);
  expect(body.entries.map((e: { type: string }) => e.type)).toEqual(['user', 'sent', 'reply', 'user', 'cancelled']);
  expect(body.suggestions).toEqual([{ key: 'k1', categoryId: category.id }]);
  expect(body.discardable).toEqual([first]);
  expect(second).not.toBe(first);
});

test('without a change the poll ends after the wait time', async () => {
  await make({ waitMs: 50 });
  const id = book('Privat');
  const revision = (await view(id)).json().revision;
  const started = Date.now();
  const res = await view(id, revision);
  expect(res.statusCode).toBe(200);
  expect(res.json().revision).toBe(revision);
  expect(Date.now() - started).toBeGreaterThanOrEqual(45);
});

test('a poll with an old revision answers at once', async () => {
  await make();
  const id = book('Privat');
  const res = await view(id, 0);
  expect(res.statusCode).toBe(200);
});

test('an old poll does not close the new book', async () => {
  await make();
  const a = book('A');
  const b = book('B');
  connect();
  const revision = (await view(a)).json().revision;
  const wait = vi.spyOn(hub, 'waitForChange');
  const pending = view(a, revision);
  await vi.waitFor(() => expect(wait).toHaveBeenCalled());

  await view(b);
  const conversation = hub.active(b)!;
  conversation.send('Hallo', []);
  const res = await pending;
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'book_not_open' });
  expect(hub.active(b)).toBe(conversation);
  expect(conversation.busy).toBe(true);
  expect(hub.active(a)).toBeNull();
});

test('the view needs the token, a known book and an open book', async () => {
  await make();
  const id = book('Privat');
  expect((await app!.inject({ url: `/api/books/${id}/assistant`, headers: { host: '127.0.0.1' } })).statusCode).toBe(401);
  expect((await view('gibt-es-nicht')).statusCode).toBe(404);
  registry.close(id);
  const closed = await view(id);
  expect(closed.statusCode).toBe(409);
  expect(closed.json()).toMatchObject({ error: 'book_not_open' });
});

test('a client that disconnects ends the waiting', async () => {
  await make();
  const id = book('Privat');
  const revision = (await view(id)).json().revision;
  await app!.listen({ host: '127.0.0.1', port: 0 });
  const port = (app!.server.address() as { port: number }).port;
  const wait = vi.spyOn(hub, 'waitForChange');
  const request = http.get({ port, host: '127.0.0.1', path: `/api/books/${id}/assistant?after=${revision}`, headers: { authorization: auth.authorization } });
  request.on('error', () => {});
  await vi.waitFor(() => expect(wait).toHaveBeenCalled());
  const signal = wait.mock.calls[0]![2];
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(signal.aborted).toBe(false);

  request.destroy();
  await vi.waitFor(() => expect(signal.aborted).toBe(true));
  await wait.mock.results[0]!.value;
});

test('stopping the server with an open poll is done within a second', async () => {
  const running = await startFromEnv({ MOSAIX_DATA_DIR: dataDir, MOSAIX_TOKEN: TOKEN });
  const base = `http://127.0.0.1:${running.port}/api/books`;
  const headers = { authorization: auth.authorization };
  const created = await fetch(base, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Privat', password: null }) });
  const { id } = await created.json() as { id: string };
  const first = await (await fetch(`${base}/${id}/assistant`, { headers })).json() as { revision: number };
  const pending = fetch(`${base}/${id}/assistant?after=${first.revision}`, { headers }).then((r) => r.status);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const started = Date.now();
  await running.stop();
  expect(Date.now() - started).toBeLessThan(1000);
  expect([200, 409]).toContain(await pending);
});

test('the desktop config matches mcp.json and hides the secret, also with Windows paths', async () => {
  const launch: LaunchSpec = {
    command: 'C:\\Users\\Jörg Müller\\AppData\\mosaix.exe', args: ['C:\\Users\\Jörg Müller\\proxy.js'], env: { ELECTRON_RUN_AS_NODE: '1' },
  };
  const dir = path.join(dataDir, 'Jörg Müller');
  await make({ launch, dir });
  await hub.setEnabled(true);
  const id = book('Privat');
  const res = await view(id);
  const { desktop, startCommand } = res.json().status;
  const file = fs.readFileSync(path.join(dir, 'assistant', 'mcp.json'), 'utf8');
  const { secret } = JSON.parse(fs.readFileSync(path.join(dir, 'assistant', 'connection.json'), 'utf8'));
  expect(JSON.parse(desktop.config)).toEqual(JSON.parse(file));
  expect(JSON.parse(desktop.config).mcpServers['finance-mosaix'].command).toBe(launch.command);
  expect(desktop.config).toBe(JSON.stringify(JSON.parse(file), null, 2));
  expect(res.body).not.toContain(secret);
  expect(startCommand).toContain(`claude "${desktop.prompt}"`);

  await hub.setEnabled(false);
  expect(hub.status().desktop).toBeNull();
});

// Kontoauszug-Anhang: Sitzung über die Auszug-Routen, dann Nachrichten mit Zeilen.
const COMDIRECT = path.join(__dirname, '../../../core/test/fixtures/statements/comdirect');
const post = (url: string, payload?: object) => app!.inject({ method: 'POST', url, headers: auth, payload });
const put = (url: string, payload: object) => app!.inject({ method: 'PUT', url, headers: auth, payload });

async function importFile(id: string) {
  const importId = (await post(`/api/books/${id}/statement-imports`)).json().importId as string;
  const up = await app!.inject({
    method: 'POST',
    url: `/api/books/${id}/statement-imports/${importId}/files`,
    payload: fs.readFileSync(path.join(COMDIRECT, 'finanzreport-2025-03-ok.pdf')),
    headers: { ...auth, 'content-type': 'application/octet-stream', 'x-file-name': 'maerz.pdf' },
  });
  expect(up.statusCode).toBe(200);
  const proposals = (await app!.inject({ url: `/api/books/${id}/statement-imports/${importId}/accounts`, headers: auth })).json() as {
    iban: string; bank: object; account: number | string | null; settled: boolean;
  }[];
  const accounts: Record<string, { bank: object; account: number | string }> = {};
  for (const p of proposals) if (!p.settled) accounts[p.iban] = { bank: p.bank, account: p.account ?? 'new:Girokonto' };
  const preview = (await post(`/api/books/${id}/statement-imports/${importId}/preview`, { accounts })).json() as {
    statements: { rows: { key: string }[] }[];
  };
  const keys = preview.statements.flatMap((s) => s.rows.map((r) => r.key));
  return { importId, accounts, keys, ibans: proposals.map((p) => p.iban) };
}

const attachment = (f: { importId: string; accounts: object }, keys: string[]) => ({ importId: f.importId, accounts: f.accounts, keys });

test('the whole way: upload, preview, send with two keys, suggest, reply, discard', async () => {
  await make();
  const id = book('Privat');
  connect();
  const f = await importFile(id);
  const categoryId = (registry.get(id).db.prepare("SELECT id FROM categories WHERE kind = 'expense' AND parent_id IS NOT NULL LIMIT 1").get() as { id: number }).id;
  const keys = f.keys.slice(0, 2);

  const sent = await post(`/api/books/${id}/assistant/messages`, { text: 'Bitte ordnen', attachment: attachment(f, keys), consent: false });
  expect(sent.statusCode, sent.body).toBe(200);
  const conversation = hub.active(id)!;
  const messageId = conversation.entries.find((e) => e.type === 'user')!.id;
  expect(messageId).toBe('m1');

  const open = conversation.callTool(messageId, 'get_open_transactions', {});
  const refs = JSON.parse((open as { payload: string }).payload).transactions.map((t: { ref: string }) => t.ref);
  conversation.callTool(messageId, 'suggest_bookings', { suggestions: refs.map((ref: string) => ({ ref, categoryId })) });
  conversation.reply(messageId, 'Fertig');

  const body = (await view(id)).json();
  expect(body.suggestions.map((s: { key: string }) => s.key).sort()).toEqual([...keys].sort());
  expect(body.discardable).toEqual(['m1']);

  const discarded = (await post(`/api/books/${id}/assistant/messages/m1/discard`)).json();
  expect(discarded).toMatchObject({ suggestions: [], discardable: [] });
});

test('without consent the send answers 409 and does not deliver', async () => {
  await make();
  const id = registry.create({ name: 'Ohne', password: null }).id;
  connect();
  const deliver = vi.spyOn(hub['connector'], 'deliver');
  const refused = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: null, consent: false });
  expect(refused.statusCode).toBe(409);
  expect(deliver).not.toHaveBeenCalled();

  const granted = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: null, consent: true });
  expect(granted.statusCode).toBe(200);
  expect(granted.json()).toMatchObject({ consent: { message: true, rows: false, balances: false }, busy: true });
  expect(deliver).toHaveBeenCalledTimes(1);

  hub.active(id)!.reply('m1', 'Antwort');
  const again = await post(`/api/books/${id}/assistant/messages`, { text: 'Noch einmal', attachment: null, consent: false });
  expect(again.statusCode).toBe(200);
});

test('an unknown key answers 404 without echoing keys or IBANs', async () => {
  await make();
  const id = book('Privat');
  connect();
  const f = await importFile(id);
  const res = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: attachment(f, ['gibt-es-nicht']), consent: false });
  expect(res.statusCode).toBe(404);
  for (const secret of [...f.keys, ...f.ibans]) expect(res.body).not.toContain(secret);
});

test('an expired statement session answers 404 import_not_found', async () => {
  let clock = 1_000_000;
  await make({ now: () => clock });
  const id = book('Privat');
  connect();
  const f = await importFile(id);
  clock += 9 * 60 * 60 * 1000;
  const res = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: attachment(f, f.keys.slice(0, 1)), consent: false });
  expect(res.statusCode).toBe(404);
  expect(res.json()).toMatchObject({ error: 'import_not_found' });
});

test('a new preview, a deleted session and a commit clear the suggestions; a running message with rows is cancelled', async () => {
  await make();
  const id = book('Privat');
  connect();
  const categoryId = (registry.get(id).db.prepare("SELECT id FROM categories WHERE kind = 'expense' AND parent_id IS NOT NULL LIMIT 1").get() as { id: number }).id;

  // Sendet mit Anhang und ordnet die Zeile zu. Antwortet nur, wenn reply true ist.
  const suggestFor = async (f: Awaited<ReturnType<typeof importFile>>, text: string, reply: boolean) => {
    await post(`/api/books/${id}/assistant/messages`, { text, attachment: attachment(f, f.keys.slice(0, 1)), consent: false });
    const conversation = hub.active(id)!;
    const messageId = conversation.entries.filter((e) => e.type === 'user').at(-1)!.id;
    const open = conversation.callTool(messageId, 'get_open_transactions', {});
    const refs = JSON.parse((open as { payload: string }).payload).transactions.map((t: { ref: string }) => t.ref);
    conversation.callTool(messageId, 'suggest_bookings', { suggestions: refs.map((ref: string) => ({ ref, categoryId })) });
    if (reply) conversation.reply(messageId, 'Fertig');
    return messageId;
  };

  // Neue Vorschau: die laufende Nachricht mit Anhang endet als abgebrochen, die Vorschläge verfallen.
  const a = await importFile(id);
  const running = await suggestFor(a, 'Eins', false);
  expect((await view(id)).json().suggestions.length).toBeGreaterThan(0);
  expect((await post(`/api/books/${id}/statement-imports/${a.importId}/preview`, { accounts: a.accounts })).statusCode).toBe(200);
  let body = (await view(id)).json();
  expect(body.suggestions).toEqual([]);
  expect(body.entries).toContainEqual({ type: 'cancelled', messageId: running });

  // Gelöschte Sitzung.
  const b = await importFile(id);
  await suggestFor(b, 'Zwei', true);
  expect((await view(id)).json().suggestions.length).toBeGreaterThan(0);
  expect((await app!.inject({ method: 'DELETE', url: `/api/books/${id}/statement-imports/${b.importId}`, headers: auth })).statusCode).toBe(204);
  expect((await view(id)).json().suggestions).toEqual([]);

  // Übernahme.
  const c = await importFile(id);
  await suggestFor(c, 'Drei', true);
  expect((await view(id)).json().suggestions.length).toBeGreaterThan(0);
  const decisions: Record<string, object> = {};
  const plan = (await post(`/api/books/${id}/statement-imports/${c.importId}/preview`, { accounts: c.accounts })).json() as {
    statements: { rows: { key: string; booking?: string; open: string[] }[] }[];
  };
  for (const row of plan.statements.flatMap((s) => s.rows)) decisions[row.key] = { booking: row.booking ?? 'new', ...(row.open.includes('partner') ? { partner: null } : {}) };
  const commit = await post(`/api/books/${id}/statement-imports/${c.importId}/commit`, { accounts: c.accounts, decisions });
  expect(commit.statusCode, commit.body).toBe(200);
  body = (await view(id)).json();
  expect(body.suggestions).toEqual([]);
});

test('a saved scope is shown, and a sample with another scope changes nothing', async () => {
  await make();
  const id = book('Privat');
  connect();
  const f = await importFile(id);
  const before = (await view(id)).json();
  const scope = { fields: { counterparty: true, purpose: false, direction: false, amount: true, date: false, account: false }, examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true };

  const saved = await put(`/api/books/${id}/assistant/scope`, scope);
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({ scope });

  const other = { fields: { counterparty: false, purpose: false, direction: false, amount: false, date: true, account: true }, examples: true, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true };
  const sample = await post(`/api/books/${id}/assistant/sample`, { attachment: attachment(f, f.keys.slice(0, 2)), scope: other });
  expect(sample.statusCode).toBe(200);
  expect(sample.json()).toMatchObject({ count: 2 });
  const after = (await view(id)).json();
  expect(after.scope).toEqual(scope);
  expect(after.entries).toEqual(before.entries);
});

test('an incomplete body answers 400 and a second message while busy answers 409', async () => {
  await make();
  const id = book('Privat');
  connect();
  const f = await importFile(id);
  const empty = await post(`/api/books/${id}/assistant/messages`, { text: '   ', attachment: null, consent: false });
  expect(empty.statusCode).toBe(400);
  const partial = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: { importId: f.importId, accounts: f.accounts }, consent: false });
  expect(partial.statusCode).toBe(400);

  expect((await post(`/api/books/${id}/assistant/messages`, { text: 'Erste', attachment: null, consent: false })).statusCode).toBe(200);
  expect((await post(`/api/books/${id}/assistant/messages`, { text: 'Zweite', attachment: null, consent: false })).statusCode).toBe(409);
});

test('a scope change ends a waiting poll at once', async () => {
  await make({ waitMs: 5000 });
  const id = book('Privat');
  const revision = (await view(id)).json().revision;
  const wait = vi.spyOn(hub, 'waitForChange');
  const started = Date.now();
  const pending = view(id, revision);
  await vi.waitFor(() => expect(wait).toHaveBeenCalled());
  const scope = { fields: { counterparty: true, purpose: true, direction: true, amount: true, date: false, account: false }, examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true };
  await put(`/api/books/${id}/assistant/scope`, scope);
  const res = await pending;
  expect(res.json().revision).toBeGreaterThan(revision);
  expect(Date.now() - started).toBeLessThan(2000);
});

test('a message with rows asks for row consent of its own, and nothing is delivered before it', async () => {
  await make();
  const id = registry.create({ name: 'Ohne Freigabe', password: null }).id;
  connect();
  const deliver = vi.spyOn(hub['connector'], 'deliver');
  const plain = await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: null, consent: true });
  expect(plain.statusCode).toBe(200);
  hub.active(id)!.reply('m1', 'Antwort');
  expect(deliver).toHaveBeenCalledTimes(1);

  const f = await importFile(id);
  const refused = await post(`/api/books/${id}/assistant/messages`, { text: 'Mit Umsätzen', attachment: attachment(f, f.keys.slice(0, 1)), consent: false });
  expect(refused.statusCode).toBe(409);
  expect(deliver).toHaveBeenCalledTimes(1);
  expect((await view(id)).json().consent).toEqual({ message: true, rows: false, balances: false });

  const granted = await post(`/api/books/${id}/assistant/messages`, { text: 'Mit Umsätzen', attachment: attachment(f, f.keys.slice(0, 1)), consent: true });
  expect(granted.statusCode).toBe(200);
  expect(granted.json().consent).toEqual({ message: true, rows: true, balances: false });
  expect(deliver).toHaveBeenCalledTimes(2);
});

test('a scope without all five parts answers 400', async () => {
  await make();
  const id = book('Privat');
  const partial = { fields: DEFAULT_SCOPE.fields, examples: false, rows: 'all', replaceRules: false };
  expect((await put(`/api/books/${id}/assistant/scope`, partial)).statusCode).toBe(400);
});

test('a booking text suggestion appears in the view', async () => {
  await make();
  const id = book('Privat');
  connect();
  const conversation = hub.conversation(id);
  const row = { key: 'k1', counterparty: 'Laden', operation: '', purpose: 'Einkauf', cents: -100, date: '2026-01-02', accountName: 'Giro', mergedText: false };
  const first = conversation.send('Eins', [row]);
  const sent = conversation.callTool(first, 'get_open_transactions', {});
  const ref = JSON.parse((sent as { payload: string }).payload).transactions[0].ref;
  conversation.callTool(first, 'suggest_bookings', { suggestions: [{ ref, text: 'REWE' }] });
  expect((await view(id)).json().suggestions).toEqual([{ key: 'k1', text: 'REWE' }]);
});

test('clear empties the entries and answers a waiting poll at once', async () => {
  await make();
  const id = book('Privat');
  connect();
  const conversation = hub.conversation(id);
  conversation.send('Hallo', []);
  conversation.reply('m1', 'Antwort');
  const revision = (await view(id)).json().revision;
  const poll = view(id, revision);
  const cleared = await post(`/api/books/${id}/assistant/clear`, { disconnect: false });
  expect(cleared.statusCode).toBe(200);
  expect(cleared.json()).toMatchObject({ entries: [], busy: false, status: { connection: { state: 'ready' } } });
  expect((await poll).json().entries).toEqual([]);
});

test('clear with disconnect ends the open wait as closed and the status is disconnected', async () => {
  await make();
  const id = book('Privat');
  const waiting = hub['connector'].wait({ id: Symbol('test'), clientName: 'claude-code' }, new AbortController().signal, () => {});
  const cleared = await post(`/api/books/${id}/assistant/clear`, { disconnect: true });
  expect(cleared.statusCode).toBe(200);
  expect(await waiting).toEqual({ type: 'closed' });
  expect(cleared.json().status.connection).toEqual({ state: 'disconnected', name: null });
});

test('cancel ends the running message', async () => {
  await make();
  const id = book('Privat');
  connect();
  await post(`/api/books/${id}/assistant/messages`, { text: 'Hallo', attachment: null, consent: false });
  const cancelled = await post(`/api/books/${id}/assistant/cancel`);
  expect(cancelled.statusCode).toBe(200);
  expect(cancelled.json()).toMatchObject({ busy: false });
  expect(cancelled.json().entries).toContainEqual({ type: 'cancelled', messageId: 'm1' });
});

const balance = { month: '2026-06', accountId: null, from: null };
const postTo = (id: string, url: string, payload: object) =>
  app!.inject({ method: 'POST', url: `/api/books/${id}/assistant${url}`, headers: auth, payload });

/** Eine Buchung mit erfundenem Text; Konto 1 ist das Standardkonto. */
function booking(db: Db, date: string, cents: number, text: string): number {
  const id = Number(db.prepare('INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, 1, ?, 0)').run(date, text).lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
  return id;
}

/** Buch mit Differenz im Juni: Stand Mai 0, Buchung -42,00, Stand Juni 8,00, also Differenz 50,00. Namen sind GEHEIM. */
function balanceBook(): string {
  // Nur die Zustimmung zur Nachricht; Umsätze und Differenzfälle gibt der Test selbst frei.
  const id = registry.create({ name: 'Privat', password: null }).id;
  const { db } = registry.get(id);
  grantConsent(db, 'mcp', 'message');
  const bank = createBankAccount(db, { name: 'Giro', accountId: 1 }).id;
  const stand = (month: string, cents: number) => db.prepare(
    `INSERT OR REPLACE INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, ?, ?, NULL, 'manual', NULL, NULL)`,
  ).run(bank, month, cents);
  stand('2026-05', 0);
  stand('2026-06', 800);
  booking(db, '2026-06-10', -4200, 'GEHEIM Laden');
  return id;
}

test('a balance preview with an empty text is answered, so the form can show it before anything is typed', async () => {
  await make();
  const id = balanceBook();
  connect();
  const res = await postTo(id, '/balance-preview', { balance, text: '' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ count: 1, outgoingText: '' });
});

test('a balance difference: the preview matches what the agent reads, and nothing is logged by the preview', async () => {
  await make();
  const id = balanceBook();
  connect();
  const preview = (await postTo(id, '/balance-preview', { balance, text: 'Warum?' })).json();
  expect(preview).toMatchObject({ from: '2026-06', count: 1, limit: 300, tooLarge: false, starts: [{ month: '2026-06', count: 1 }], outgoingText: 'Warum?' });
  expect(preview.payload).toEqual(expect.any(String));
  expect((await view(id)).json().entries).toEqual([]);

  const sent = await postTo(id, '/messages', { text: 'Warum?', attachment: null, consent: true, balance });
  expect(sent.statusCode).toBe(200);
  const body = sent.json();
  expect(body.consent).toEqual({ message: true, rows: false, balances: true });
  const messageId = body.entries[0].id;
  const conversation = hub.conversation(id);
  expect(conversation.callTool(messageId, 'get_balance_case', {})).toEqual({ ok: true, payload: preview.payload });

  conversation.reply(messageId, 'Die Buchung [b1] ist zu prüfen.');
  const shown = (await view(id)).json();
  expect(shown.entries.at(-1)).toMatchObject({ type: 'reply', messageId, text: 'Die Buchung [b1] ist zu prüfen.' });
  expect(shown.entries.at(-1).values).toHaveProperty('[b1]');
  expect(shown.balance).toEqual({ obscure: false, active: false, namesSent: false });
  // Die Oberfläche zeigt die echten Werte der Antwort; an den Agenten geht nur die Vorschau.
  expect(JSON.stringify([preview, body])).not.toContain('GEHEIM');
  expect(conversation.entries.filter((e) => e.type === 'sent').map((e) => e.payload).join()).not.toContain('GEHEIM');
});

test('a fix shows in the view and turns stale when its booking changes', async () => {
  await make();
  const id = balanceBook();
  connect();
  const messageId = (await postTo(id, '/messages', { text: 'Warum?', attachment: null, consent: true, balance })).json().entries[0].id;
  const conversation = hub.conversation(id);
  const fix = { kind: 'edit', refs: ['b1'], field: 'amount', reason: 'Betrag' };
  expect(conversation.callTool(messageId, 'suggest_balance_fix', { fixes: [fix] })).toMatchObject({ ok: true });
  conversation.reply(messageId, 'Ein Betrag ist vermutlich falsch.');

  expect((await view(id)).json().entries).toContainEqual(expect.objectContaining({ type: 'fix', messageId, stale: false }));
  registry.get(id).db.prepare('UPDATE transaction_lines SET amount_cents = -4300').run();
  expect((await view(id)).json().entries).toContainEqual(expect.objectContaining({ type: 'fix', messageId, stale: true }));
});

test('a balance case is refused without a difference, when too large, with an attachment, and for an unknown account', async () => {
  await make();
  const id = balanceBook();
  connect();
  const { db } = registry.get(id);

  db.prepare("UPDATE balance_checks SET amount_cents = -4200 WHERE month = '2026-06'").run();
  const none = await postTo(id, '/balance-preview', { balance, text: 'Warum?' });
  expect(none.statusCode).toBe(409);
  expect(none.json().error).toBe('no_balance_difference');
  const noneSent = await postTo(id, '/messages', { text: 'Warum?', attachment: null, consent: true, balance });
  expect(noneSent.json().error).toBe('no_balance_difference');
  expect((await view(id)).json()).toMatchObject({ entries: [], consent: { balances: false } });

  db.prepare("UPDATE balance_checks SET amount_cents = 800 WHERE month = '2026-06'").run();
  const both = await postTo(id, '/messages', { text: 'Warum?', attachment: { importId: 'nope', accounts: {}, keys: [] }, consent: false, balance });
  expect(both.statusCode).toBe(409);
  expect(both.json().error).toBe('assistant_unavailable');

  const unknown = await postTo(id, '/balance-preview', { balance: { ...balance, accountId: 999 }, text: 'Warum?' });
  expect(unknown.statusCode).toBe(404);

  for (let i = 0; i < 301; i += 1) booking(db, '2026-06-11', 0, 'Zusatz');
  const large = (await postTo(id, '/balance-preview', { balance, text: 'Warum?' })).json();
  expect(large).toMatchObject({ tooLarge: true, payload: null, count: 302 });
  const largeSent = await postTo(id, '/messages', { text: 'Warum?', attachment: null, consent: true, balance });
  expect(largeSent.statusCode).toBe(409);
  expect(largeSent.json().error).toBe('balance_case_too_large');
});

test('the amounts setting is kept, and clear with disconnect forgets the aliases and the agent', async () => {
  await make();
  const id = balanceBook();
  connect();
  const on = await app!.inject({ method: 'PUT', url: `/api/books/${id}/assistant/obscure`, headers: auth, payload: { on: true } });
  expect(on.statusCode).toBe(200);
  expect(on.json().balance).toEqual({ obscure: true, active: null, namesSent: false });

  await postTo(id, '/messages', { text: 'Warum?', attachment: null, consent: true, balance });
  expect((await view(id)).json().balance).toEqual({ obscure: true, active: true, namesSent: false });

  const cleared = await app!.inject({ method: 'POST', url: `/api/books/${id}/assistant/clear`, headers: auth, payload: { disconnect: true } });
  expect(cleared.statusCode).toBe(200);
  expect(cleared.json()).toMatchObject({ status: { connection: { state: 'disconnected' } }, balance: { active: null } });
});
