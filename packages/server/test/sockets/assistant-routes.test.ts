import './fallback';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssistantUnavailableError, BookRegistry, createCategory } from '@mosaix/core';
import { grantConsent } from '@mosaix/core/assistant';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildServer } from '../../src/app';
import { AssistantHub } from '../../src/assistant/hub';
import type { LaunchSpec } from '../../src/assistant/endpoint';

const TOKEN = 'a'.repeat(64);
const PROXY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'assistant', 'proxy-bin.ts');
const LAUNCH: LaunchSpec = { command: process.execPath, args: ['--import', 'tsx', PROXY], env: {} };
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };

let dataDir: string;
let registry: BookRegistry;
let hub: AssistantHub | undefined;
let app: Awaited<ReturnType<typeof buildServer>> | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-assistant-routes-'));
  registry = new BookRegistry(dataDir);
});

afterEach(async () => {
  await app?.close();
  await hub?.stop();
  registry.closeAll();
  app = undefined;
  hub = undefined;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function make(launch: LaunchSpec | null = LAUNCH) {
  hub = new AssistantHub({ registry, dataDir, launch, version: '0.0.0-test', env: {} });
  app = await buildServer({ registry, token: TOKEN, version: '0.0.0-test', assistant: hub });
  return app;
}

function secret(): string {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'assistant', 'connection.json'), 'utf8')).secret;
}

test('the assistant routes require the token', async () => {
  const server = await make();
  expect((await server.inject({ url: '/api/assistant', headers: { host: '127.0.0.1' } })).statusCode).toBe(401);
  const put = await server.inject({
    method: 'PUT', url: '/api/assistant', payload: { enabled: true }, headers: { host: '127.0.0.1', 'content-type': 'application/json' },
  });
  expect(put.statusCode).toBe(401);
});

test('GET reports the switched-off state', async () => {
  const server = await make();
  const res = await server.inject({ url: '/api/assistant', headers: auth });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    available: true, enabled: false, connection: { state: 'disconnected', name: null }, startCommand: null, desktop: null,
    model: 'haiku', cacheExpiresAt: null, keepCacheWarm: false,
  });
});

test('PUT switches on and off and never shows the secret', async () => {
  const server = await make();
  const on = await server.inject({ method: 'PUT', url: '/api/assistant', payload: { enabled: true }, headers: auth });
  expect(on.statusCode).toBe(200);
  expect(on.json()).toMatchObject({ enabled: true, startCommand: expect.stringContaining('--mcp-config') });
  expect(on.body).not.toContain(secret());

  const status = await server.inject({ url: '/api/assistant', headers: auth });
  expect(status.json()).toMatchObject({ enabled: true });
  expect(status.body).not.toContain(secret());

  const off = await server.inject({ method: 'PUT', url: '/api/assistant', payload: { enabled: false }, headers: auth });
  expect(off.statusCode).toBe(200);
  expect(off.json()).toMatchObject({ enabled: false, startCommand: null });
});

test('PUT without a launch spec answers 409', async () => {
  const server = await make(null);
  const get = await server.inject({ url: '/api/assistant', headers: auth });
  expect(get.json()).toMatchObject({ available: false, enabled: false });
  const put = await server.inject({ method: 'PUT', url: '/api/assistant', payload: { enabled: true }, headers: auth });
  expect(put.statusCode).toBe(409);
  expect(put.json()).toMatchObject({ error: 'assistant_unavailable' });
});

test('PUT rejects a body without a boolean', async () => {
  const server = await make();
  const res = await server.inject({ method: 'PUT', url: '/api/assistant', payload: { enabled: 'ja' }, headers: auth });
  expect(res.statusCode).toBe(400);
});

test('PUT stores model and keepCacheWarm and keeps them when omitted', async () => {
  const server = await make();
  const put = (payload: object) => server.inject({ method: 'PUT', url: '/api/assistant', payload, headers: auth });
  const on = await put({ enabled: true, model: 'opus', keepCacheWarm: true });
  expect(on.json()).toMatchObject({ model: 'opus', keepCacheWarm: true, startCommand: expect.stringContaining('--model opus') });
  expect((await put({ enabled: true })).json()).toMatchObject({ model: 'opus', keepCacheWarm: true });
  const none = await put({ enabled: true, model: null });
  expect(none.json()).toMatchObject({ model: null, keepCacheWarm: true });
  expect(none.json().startCommand).not.toContain('--model');
  expect(none.json().desktop.config).not.toContain('opus');
});

test('PUT rejects an unknown model', async () => {
  const server = await make();
  const res = await server.inject({ method: 'PUT', url: '/api/assistant', payload: { enabled: true, model: 'gpt' }, headers: auth });
  expect(res.statusCode).toBe(400);
});

test('closing a book ends its conversation', async () => {
  const server = await make();
  const id = registry.create({ name: 'Privat', password: null }).id;
  const conversation = hub!.conversation(id);
  const res = await server.inject({ method: 'POST', url: `/api/books/${id}/close`, headers: auth });
  expect(res.statusCode).toBe(204);
  expect(() => conversation.send('x', [])).toThrow(AssistantUnavailableError);
  registry.open(id, null);
  expect(hub!.conversation(id)).not.toBe(conversation);
});

test('deleting a category keeps the conversation entries, closing the book ends them', async () => {
  const server = await make();
  const id = registry.create({ name: 'Privat', password: null }).id;
  const db = registry.get(id).db;
  grantConsent(db, 'mcp');
  const conversation = hub!.conversation(id);
  // Eine Sitzung verbinden, damit die Nachricht im Verlauf steht.
  void hub!['connector'].wait({ id: Symbol('claude'), clientName: 'claude-code' }, new AbortController().signal, () => {});
  conversation.send('Hallo', []);
  expect(conversation.entries).toHaveLength(1);

  const categoryId = createCategory(db, { name: 'Test', parentId: null }).id;
  const deleted = await server.inject({ method: 'DELETE', url: `/api/books/${id}/categories/${categoryId}`, headers: auth });
  expect(deleted.statusCode).toBe(204);
  expect(hub!.conversation(id)).toBe(conversation);
  expect(conversation.entries).toHaveLength(1);

  const res = await server.inject({ method: 'POST', url: `/api/books/${id}/close`, headers: auth });
  expect(res.statusCode).toBe(204);
  expect(conversation.entries).toHaveLength(0);
  registry.open(id, null);
  expect(hub!.conversation(id)).not.toBe(conversation);
});
