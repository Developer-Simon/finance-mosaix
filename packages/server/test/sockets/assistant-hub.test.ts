import './fallback';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssistantUnavailableError, BookNotOpenError, BookRegistry } from '@mosaix/core';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { AssistantHub, launchFromEnv } from '../../src/assistant/hub';

// Zählt, wie oft ein Socket-Server geöffnet und geschlossen wird.
const opened = vi.hoisted(() => ({ open: 0, closed: 0 }));
vi.mock('../../src/assistant/listener', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/assistant/listener')>();
  return {
    ...mod,
    listen: async (...args: Parameters<typeof mod.listen>) => {
      const listener = await mod.listen(...args);
      opened.open += 1;
      return { close: async () => { opened.closed += 1; return listener.close(); } };
    },
  };
});
import type { LaunchSpec } from '../../src/assistant/endpoint';

const PROXY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'assistant', 'proxy-bin.ts');
// Ohne echte Sockets bekommt auch der Proxy-Kindprozess die TCP-Umleitung (child.ts).
const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'child.ts');
const LAUNCH: LaunchSpec = {
  command: process.execPath,
  args: ['--import', 'tsx', ...(inject('unixSockets') ? [] : ['--import', CHILD]), PROXY],
  env: {},
};

let root: string;
let dataDir: string;
let registry: BookRegistry;
let hubs: AssistantHub[];
let clients: Client[];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-hub-'));
  // Umlaute und Leerzeichen im Datenordner müssen funktionieren.
  dataDir = path.join(root, 'Jörg Müller');
  fs.mkdirSync(dataDir);
  registry = new BookRegistry(dataDir);
  hubs = [];
  clients = [];
});

afterEach(async () => {
  for (const client of clients) await client.close().catch(() => {});
  for (const hub of hubs) await hub.stop();
  registry.closeAll();
  fs.rmSync(root, { recursive: true, force: true });
});

function hubWith(launch: LaunchSpec | null = LAUNCH, dir = dataDir): AssistantHub {
  const hub = new AssistantHub({ registry, dataDir: dir, launch, version: '1.0.0', env: {} });
  hubs.push(hub);
  return hub;
}

/** Startet den Proxy so, wie Claude Code es über die MCP-Datei tut. */
async function connectAgent(name = 'test-agent'): Promise<Client> {
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'assistant', 'mcp.json'), 'utf8'));
  const server = config.mcpServers['finance-mosaix'];
  const client = new Client({ name, version: '0.1.0' }, { capabilities: {} });
  clients.push(client);
  await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: server.env }));
  return client;
}

/** Ruft wait_for_message auf, ohne auf die Antwort zu warten. */
function startWaiting(client: Client): void {
  void client.callTool({ name: 'wait_for_message', arguments: {} }).catch(() => undefined);
}

function readConnection(): { socketPath: string; secret: string } {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'assistant', 'connection.json'), 'utf8'));
}

/** Prüft, ob der Endpunkt das Geheimnis annimmt: die Verbindung bleibt offen. */
function admitted(socketPath: string, secret: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.on('error', () => resolve(false));
    socket.on('close', () => resolve(false));
    socket.write(`${secret}\n`);
    setTimeout(() => {
      resolve(true);
      socket.destroy();
    }, 300);
  });
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Bedingung nicht erreicht');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('switching on opens the endpoint and the real proxy reaches the server', async () => {
  const hub = hubWith();
  const status = await hub.setEnabled(true);
  expect(status).toMatchObject({ available: true, enabled: true, connection: { state: 'disconnected', name: null } });
  expect(status.startCommand).toContain(path.join(dataDir, 'assistant', 'mcp.json'));

  const agent = await connectAgent();
  const { tools } = await agent.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['wait_for_message', 'send_reply']));

  startWaiting(agent);
  await until(() => hub.status().connection.state === 'ready');
  expect(hub.status().connection.name).toBe('test-agent');
});

test('switching off disconnects the agent and the old secret no longer works', async () => {
  const hub = hubWith();
  await hub.setEnabled(true);
  const old = readConnection();
  const agent = await connectAgent();
  startWaiting(agent);
  await until(() => hub.status().connection.state === 'ready');

  const status = await hub.setEnabled(false);
  expect(status).toMatchObject({ enabled: false, startCommand: null, connection: { state: 'disconnected', name: null } });
  expect(fs.existsSync(path.join(dataDir, 'assistant', 'connection.json'))).toBe(false);

  await hub.setEnabled(true);
  const fresh = readConnection();
  expect(fresh.secret).not.toBe(old.secret);
  expect(await admitted(old.socketPath, old.secret)).toBe(false);
  expect(await admitted(fresh.socketPath, fresh.secret)).toBe(true);
});

test('the switch survives a restart of the server', async () => {
  const first = hubWith();
  await first.setEnabled(true);
  await first.stop();

  const second = hubWith();
  await second.start();
  expect(second.status()).toMatchObject({ enabled: true, startCommand: expect.any(String) });
  const agent = await connectAgent();
  await agent.listTools();
});

test('switching or closing the book ends the conversation and the agent stays connected', async () => {
  const hub = hubWith();
  await hub.setEnabled(true);
  const privat = registry.create({ name: 'Privat', password: null }).id;
  const firma = registry.create({ name: 'Firma', password: null }).id;
  const agent = await connectAgent();
  startWaiting(agent);
  await until(() => hub.status().connection.state === 'ready');

  const first = hub.conversation(privat);
  expect(hub.conversation(privat)).toBe(first);
  const second = hub.conversation(firma);
  expect(second).not.toBe(first);
  expect(() => first.send('alt', [])).toThrow(AssistantUnavailableError);
  expect(hub.status().connection.state).toBe('ready');

  hub.dropBook(firma);
  expect(() => second.send('neu', [])).toThrow(AssistantUnavailableError);
  expect(hub.status().connection.state).toBe('ready');

  registry.close(firma);
  expect(() => hub.conversation(firma)).toThrow(BookNotOpenError);
});

test('without a launch spec the assistant is unavailable', async () => {
  const hub = hubWith(null);
  await hub.start();
  expect(hub.status()).toEqual({
    available: false, enabled: false, connection: { state: 'disconnected', name: null }, startCommand: null, desktop: null,
    model: 'haiku', cacheExpiresAt: null, keepCacheWarm: false,
  });
  await expect(hub.setEnabled(true)).rejects.toMatchObject({ code: 'assistant_unavailable' });
  expect(fs.existsSync(path.join(dataDir, 'assistant-settings.json'))).toBe(false);
});

test('a failed start keeps the server up with the assistant off', async () => {
  fs.writeFileSync(path.join(dataDir, 'assistant-settings.json'), JSON.stringify({ enabled: true }));
  // Der Endpunkt-Ordner ist eine Datei, also kann der Hub nicht öffnen.
  fs.writeFileSync(path.join(dataDir, 'assistant'), 'blockiert');
  const hub = hubWith();
  await expect(hub.start()).resolves.toBeUndefined();
  expect(hub.status()).toMatchObject({ enabled: false, startCommand: null });
  await expect(hub.setEnabled(true)).rejects.toMatchObject({ code: 'assistant_unavailable' });
});

test('a broken settings file counts as switched off', async () => {
  fs.writeFileSync(path.join(dataDir, 'assistant-settings.json'), '{kaputt');
  const hub = hubWith();
  await hub.start();
  expect(hub.status()).toMatchObject({ available: true, enabled: false, startCommand: null });
});

test('model and keepCacheWarm survive a restart; null stays null', async () => {
  const first = hubWith();
  await first.setEnabled(true, { model: null, keepCacheWarm: true });
  await first.stop();

  const second = hubWith();
  expect(second.status()).toMatchObject({ model: null, keepCacheWarm: true });
  await second.start();
  expect(second.status().startCommand).not.toContain('--model');
  await second.setEnabled(false, { model: 'sonnet' });
  expect(hubWith().status()).toMatchObject({ enabled: false, model: 'sonnet', keepCacheWarm: true });
});

test('an unknown stored model counts as the default', () => {
  fs.writeFileSync(path.join(dataDir, 'assistant-settings.json'), JSON.stringify({ enabled: false, model: 'gpt', keepCacheWarm: 'ja' }));
  expect(hubWith().status()).toMatchObject({ model: 'haiku', keepCacheWarm: false });
});

test('a connected Claude Code reports when the prompt cache expires', async () => {
  const hub = hubWith();
  await hub.setEnabled(true);
  const agent = await connectAgent('claude-code');
  const before = Date.now();
  startWaiting(agent);
  await until(() => hub.status().connection.state === 'ready');
  const expires = Date.parse(hub.status().cacheExpiresAt!);
  expect(expires).toBeGreaterThanOrEqual(before + 60 * 60_000);
  expect(expires).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
});

test('MOSAIX_ASSISTANT_LAUNCH is read, broken JSON counts as absent', () => {
  expect(launchFromEnv(JSON.stringify(LAUNCH))).toEqual(LAUNCH);
  expect(launchFromEnv('{kaputt')).toBeNull();
  expect(launchFromEnv(JSON.stringify({ command: 'x', args: [1], env: {} }))).toBeNull();
  expect(launchFromEnv(undefined)).toBeNull();
});

test('overlapping switch calls leave no socket server behind', async () => {
  const hub = hubWith();
  const before = { ...opened };
  await Promise.all([hub.setEnabled(true), hub.setEnabled(true)]);
  expect(opened.open - before.open).toBe(1);
  await hub.setEnabled(false);
  expect(opened.open - before.open).toBe(opened.closed - before.closed);
});

test('a change listener may read the conversation of the book', async () => {
  const hub = hubWith();
  const id = registry.create({ name: 'Privat', password: null }).id;
  hub.onChange(() => { hub.conversation(id); });
  const conversation = hub.conversation(id);
  expect(hub.conversation(id)).toBe(conversation);
  const status = await hub.setEnabled(true);
  expect(status).toMatchObject({ enabled: true });
  expect(hub.status().startCommand).toEqual(expect.any(String));
});
