import './fallback';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';
import { prepareEndpoint, type Endpoint, type LaunchSpec } from '../../src/assistant/endpoint';
import { listen, type Listener } from '../../src/assistant/listener';
import { runProxy } from '../../src/assistant/proxy';

const launch: LaunchSpec = { command: 'node', args: ['proxy.js'], env: {} };
const OFF_MESSAGE = 'Finance mosaix is not running or the assistant is switched off.\n';
const isWindows = process.platform === 'win32';

let dir: string;
let endpoint: Endpoint;
let listener: Listener | undefined;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-proxy-'));
  endpoint = prepareEndpoint(dir, launch, process.platform);
  listener = undefined;
});

afterEach(async () => {
  await listener?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Öffnet einen rohen Client, schickt die erste Nachricht und liefert den Socket. */
function rawClient(socketPath: string, first: Buffer | string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.write(first);
      resolve(socket);
    });
  });
}

/** Wartet, bis der Client geschlossen ist, und liefert dann die empfangenen Bytes. */
function untilClosed(socket: net.Socket): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.once('error', () => undefined);
    socket.once('close', () => resolve(Buffer.concat(chunks)));
  });
}

function collector(): { stream: Writable; text: () => string } {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) { chunks.push(chunk); cb(); },
  });
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') };
}

test('leitet Bytes in beide Richtungen weiter, auch 1 MB im selben Paket wie das Geheimnis', async () => {
  listener = await listen(endpoint, (socket) => {
    socket.on('data', (chunk: Buffer) => socket.write(chunk));
  });
  const payload = Buffer.alloc(1024 * 1024, 'x');
  const client = await rawClient(endpoint.socketPath, Buffer.concat([Buffer.from(`${endpoint.secret}\n`), payload]));
  const received: Buffer[] = [];
  let total = 0;
  await new Promise<void>((resolve) => {
    client.on('data', (chunk: Buffer) => {
      received.push(chunk);
      total += chunk.length;
      if (total >= payload.length) resolve();
    });
  });
  client.destroy();
  expect(Buffer.concat(received).equals(payload)).toBe(true);
});

test('gibt Bytes nach dem Zeilenende an onConnection weiter', async () => {
  const seen: Buffer[] = [];
  listener = await listen(endpoint, (socket) => {
    socket.on('data', (chunk: Buffer) => seen.push(chunk));
  });
  const client = await rawClient(endpoint.socketPath, `${endpoint.secret}\nhallo`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  client.destroy();
  expect(Buffer.concat(seen).toString('utf8')).toBe('hallo');
});

test('schließt Verbindungen mit falschem Geheimnis ohne onConnection', async () => {
  let calls = 0;
  listener = await listen(endpoint, () => { calls += 1; });
  const client = await rawClient(endpoint.socketPath, `${'0'.repeat(64)}\n`);
  await untilClosed(client);
  expect(calls).toBe(0);
});

test('schließt Verbindungen ohne Zeilenende nach 2 Sekunden', async () => {
  let calls = 0;
  listener = await listen(endpoint, () => { calls += 1; });
  const client = await rawClient(endpoint.socketPath, endpoint.secret);
  const started = Date.now();
  await untilClosed(client);
  expect(Date.now() - started).toBeGreaterThanOrEqual(1500);
  expect(calls).toBe(0);
});

test('schließt Verbindungen mit 201 Bytes vor dem Zeilenende', async () => {
  let calls = 0;
  listener = await listen(endpoint, () => { calls += 1; });
  const client = await rawClient(endpoint.socketPath, 'a'.repeat(201));
  await untilClosed(client);
  expect(calls).toBe(0);
});

test('schließt Verbindungen mit 201 Bytes vor dem Zeilenende auch mit Zeilenende', async () => {
  let calls = 0;
  listener = await listen(endpoint, () => { calls += 1; });
  const client = await rawClient(endpoint.socketPath, `${'a'.repeat(201)}\n`);
  await untilClosed(client);
  expect(calls).toBe(0);
});

test('close beendet runProxy mit Code 0', async () => {
  let markConnected!: () => void;
  const connected = new Promise<void>((resolve) => { markConnected = resolve; });
  listener = await listen(endpoint, () => markConnected());
  const stdin = new PassThrough();
  const stdout = collector();
  const stderr = collector();
  const done = runProxy({ connectionFile: endpoint.connectionFile, stdin, stdout: stdout.stream, stderr: stderr.stream });
  await connected;
  await listener.close();
  expect(await done).toBe(0);
  expect(stderr.text()).toBe('');
});

test('Ende von stdin beendet runProxy mit Code 0', async () => {
  let markConnected!: () => void;
  const connected = new Promise<void>((resolve) => { markConnected = resolve; });
  listener = await listen(endpoint, (socket) => {
    markConnected();
    socket.on('data', (chunk: Buffer) => socket.write(chunk));
  });
  const stdin = new PassThrough();
  const stdout = collector();
  const stderr = collector();
  const done = runProxy({ connectionFile: endpoint.connectionFile, stdin, stdout: stdout.stream, stderr: stderr.stream });
  await connected;
  stdin.end('ping');
  expect(await done).toBe(0);
  expect(stdout.text()).toBe('ping');
});

test('fehlende Verbindungsdatei ergibt Code 1 mit fester Meldung', async () => {
  const stdout = collector();
  const stderr = collector();
  const code = await runProxy({
    connectionFile: path.join(dir, 'missing.json'),
    stdin: new PassThrough(),
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  expect(code).toBe(1);
  expect(stderr.text()).toBe(OFF_MESSAGE);
  expect(stdout.text()).toBe('');
});

test('toter Socket ergibt Code 1 mit fester Meldung', async () => {
  const deadSocket = process.platform === 'win32'
    ? `\\\\.\\pipe\\mosaix-dead-${randomBytes(8).toString('hex')}`
    : path.join(dir, 'dead.sock');
  fs.writeFileSync(endpoint.connectionFile, JSON.stringify({ socketPath: deadSocket, secret: endpoint.secret }));
  const stdout = collector();
  const stderr = collector();
  const code = await runProxy({
    connectionFile: endpoint.connectionFile,
    stdin: new PassThrough(),
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  expect(code).toBe(1);
  expect(stderr.text()).toBe(OFF_MESSAGE);
  expect(stdout.text()).toBe('');
});

test.runIf(!isWindows && inject('unixSockets'))('setzt den Socket auf 0600', async () => {
  listener = await listen(endpoint, () => undefined);
  expect(fs.statSync(endpoint.socketPath).mode & 0o777).toBe(0o600);
});
