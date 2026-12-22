import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BookRegistry } from '@mosaix/core';
import { DEFAULT_SCOPE, grantConsent } from '@mosaix/core/assistant';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildServer } from '../src/app';
import { AssistantHub } from '../src/assistant/hub';
import type { LaunchSpec } from '../src/assistant/endpoint';
import { startFromEnv } from '../src/main';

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

async function make(opts: { waitMs?: number; launch?: LaunchSpec | null; dir?: string } = {}) {
  hub = new AssistantHub({
    registry, dataDir: opts.dir ?? dataDir, launch: opts.launch === undefined ? LAUNCH : opts.launch, version: '0.0.0-test', env: {},
  });
  app = await buildServer({
    registry, token: TOKEN, version: '0.0.0-test', assistant: hub,
    ...(opts.waitMs === undefined ? {} : { assistantWaitMs: opts.waitMs }),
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
    busy: false, entries: [], discardable: [], suggestions: [], scope: DEFAULT_SCOPE, consent: false,
  });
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
  expect(body).toMatchObject({ busy: false, consent: true, revision: hub.revision });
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
  const category = db.prepare("SELECT id FROM categories WHERE kind = 'expense' LIMIT 1").get() as { id: number };
  const row = { key: 'k1', counterparty: 'Laden', operation: '', purpose: 'Einkauf', cents: -100, date: '2026-01-02', accountName: 'Giro', mergedText: false };
  const first = conversation.send('Eins', [row]);
  const sent = conversation.callTool(first, 'get_open_transactions', {});
  expect(sent.ok).toBe(true);
  const ref = JSON.parse((sent as { payload: string }).payload).transactions[0].ref;
  conversation.callTool(first, 'suggest_categories', { suggestions: [{ ref, categoryId: category.id }] });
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
