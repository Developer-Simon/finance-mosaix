import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { PassThrough, Writable } from 'node:stream';
import { expect, test } from 'vitest';
import type { anonymizeStatement } from '@mosaix/anonymize';
import { checkHealth, smokeAnonymize, smokeAssistant, smokeBook, smokeStatement } from '../src/main/smoke';

type Reply = number | { status: number; body?: unknown };

// Answers requests in order and records "<METHOD> <pfad+query>" for each one.
function fakeFetch(calls: string[], replies: Reply[]): typeof fetch {
  let next = 0;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
    const reply = replies[next++] as Reply;
    const { status, body } = typeof reply === 'number' ? { status: reply, body: undefined } : reply;
    if (body === undefined) return new Response(null, { status });
    if (Buffer.isBuffer(body)) return new Response(new Uint8Array(body), { status });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const created = { status: 201, body: { id: 'smoke' } };

test('checkHealth is true only for 200 with the token', async () => {
  const srv = http.createServer((req, res) => {
    res.statusCode = req.headers.authorization === 'Bearer t' ? 200 : 401;
    res.end('{}');
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  expect(await checkHealth(base, 't')).toBe(true);
  expect(await checkHealth(base, 'x')).toBe(false);
  srv.close();
  expect(await checkHealth(base, 't', 500)).toBe(false);
});

test('smokeBook walks create, close, wrong password, open and export', async () => {
  const calls: string[] = [];
  const fake = fakeFetch(calls, [created, 204, 401, 200, { status: 200, body: Buffer.from('PK\x03\x04rest', 'binary') }]);
  await smokeBook('http://127.0.0.1:1', 't', fake);
  expect(calls).toEqual([
    'POST /api/books', 'POST /api/books/smoke/close', 'POST /api/books/smoke/open',
    'POST /api/books/smoke/open', 'GET /api/books/smoke/exports/2026/file?bookings=false',
  ]);
});

test('smokeBook fails when the wrong password opens the book', async () => {
  const fake = fakeFetch([], [created, 204, 200]);
  await expect(smokeBook('http://127.0.0.1:1', 't', fake)).rejects.toThrow(/wrong password/);
});

const unsupported = { status: 200, body: { fileName: 'smoke.pdf', accepted: false, accounts: [], rejection: { reason: 'unsupported', page: null, line: null } } };

test('smokeStatement uploads a PDF and expects the rejection unsupported', async () => {
  const calls: string[] = [];
  const fake = fakeFetch(calls, [created, { status: 201, body: { importId: 'imp' } }, unsupported]);
  await smokeStatement('http://127.0.0.1:1', 't', fake);
  expect(calls).toEqual([
    'POST /api/books', 'POST /api/books/smoke/statement-imports',
    'POST /api/books/smoke/statement-imports/imp/files',
  ]);
});

test('smokeStatement fails on any other rejection reason', async () => {
  const other = { status: 200, body: { fileName: 'smoke.pdf', accepted: false, accounts: [], rejection: { reason: 'no_text', page: null, line: null } } };
  const fake = fakeFetch([], [created, { status: 201, body: { importId: 'imp' } }, other]);
  await expect(smokeStatement('http://127.0.0.1:1', 't', fake)).rejects.toThrow(/expected rejection unsupported, got no_text/);
});

test('smokeAnonymize passes when the anonymizer reports ok', async () => {
  const fake = (async () => ({ ok: true, pdf: new Uint8Array(), items: [], layout: '', replacements: 0, profile: undefined, report: '' })) as unknown as typeof anonymizeStatement;
  await expect(smokeAnonymize(fake)).resolves.toBeUndefined();
});

test('smokeAnonymize fails when the anonymizer does not report ok', async () => {
  const fake = (async () => ({ ok: false, reason: 'no-text' })) as unknown as typeof anonymizeStatement;
  await expect(smokeAnonymize(fake)).rejects.toThrow(/smoke anonymize: expected ok, got no-text/);
});

// Ein Fake-Prozess, der MCP-Zeilen beantwortet. `tools` bestimmt, was tools/list liefert.
// Er endet nicht mehr mit stdin, sondern nur, wenn der Test ihn beendet (wie der Proxy nach dem Ausschalten).
function fakeProxy(tools: string[], calls: string[]) {
  const child = new EventEmitter() as EventEmitter & { stdin: Writable; stdout: PassThrough; stderr: PassThrough; exitCode: number | null; kill: () => boolean };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.kill = () => true;
  child.stdin = new Writable({
    write(chunk, _enc, cb) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const msg = JSON.parse(line) as { id?: number; method: string };
        calls.push(msg.method);
        if (msg.id === undefined) continue;
        const result = msg.method === 'initialize'
          ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'finance-mosaix', version: '0' } }
          : { tools: tools.map((name) => ({ name, inputSchema: { type: 'object' } })) };
        child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
      }
      cb();
    },
  });
  return child;
}

function mcpConfig(): { file: string; startCommand: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-smoke-test-'));
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: { 'finance-mosaix': { command: 'node', args: ['proxy.js', path.join(dir, 'connection.json')], env: { ELECTRON_RUN_AS_NODE: '1' } } },
  }));
  return { file, startCommand: `claude "x" --tools=WaitForMcpServers --mcp-config "${file}" --allowedTools=mcp__finance-mosaix` };
}

test('smokeAssistant switches on, lists the tools with stdin open, switches off and waits for the proxy to exit', async () => {
  const { file, startCommand } = mcpConfig();
  const calls: string[] = [];
  const spawned: unknown[] = [];
  let proxy: ReturnType<typeof fakeProxy> | undefined;
  let stdinOpenAtSwitchOff: boolean | undefined;
  const inner = fakeFetch(calls, [{ status: 200, body: { startCommand } }, { status: 200, body: {} }]);
  // Beim Ausschalten: stdin muss noch offen sein; danach beendet sich der Proxy.
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.body === JSON.stringify({ enabled: false })) {
      stdinOpenAtSwitchOff = proxy !== undefined && !proxy.stdin.writableFinished;
      proxy?.emit('exit', 0);
    }
    return inner(input, init);
  }) as typeof fetch;
  const spawnFn = ((command: string, args: string[], opts: { env: Record<string, string> }) => {
    spawned.push({ command, args, env: opts.env.ELECTRON_RUN_AS_NODE });
    proxy = fakeProxy(['wait_for_message', 'send_reply'], []);
    return proxy;
  }) as unknown as typeof spawn;
  await smokeAssistant('http://127.0.0.1:1', 't', fake, spawnFn);
  expect(calls).toEqual(['PUT /api/assistant', 'PUT /api/assistant']);
  expect(stdinOpenAtSwitchOff).toBe(true);
  expect(spawned).toEqual([{ command: 'node', args: ['proxy.js', path.join(path.dirname(file), 'connection.json')], env: '1' }]);
});

test('smokeAssistant fails when the proxy does not exit after the switch off', async () => {
  const { startCommand } = mcpConfig();
  const fake = fakeFetch([], [{ status: 200, body: { startCommand } }, { status: 200, body: {} }]);
  const spawnFn = (() => fakeProxy(['wait_for_message'], [])) as unknown as typeof spawn;
  await expect(smokeAssistant('http://127.0.0.1:1', 't', fake, spawnFn)).rejects.toThrow(/end of the proxy process/);
}, 15000);

test('smokeAssistant fails without the secret when wait_for_message is missing', async () => {
  const { startCommand } = mcpConfig();
  const fake = fakeFetch([], [{ status: 200, body: { startCommand } }, { status: 200, body: {} }]);
  const spawnFn = (() => fakeProxy(['send_reply'], [])) as unknown as typeof spawn;
  const error = await smokeAssistant('http://127.0.0.1:1', 'GEHEIM-TOKEN-4711', fake, spawnFn).catch((e: unknown) => e);
  expect(String(error)).toMatch(/wait_for_message missing/);
  expect(String(error)).not.toContain('GEHEIM-TOKEN-4711');
});

test('smokeAssistant fails when the switch on is refused', async () => {
  const fake = fakeFetch([], [409]);
  await expect(smokeAssistant('http://127.0.0.1:1', 't', fake)).rejects.toThrow(/expected 200, got 409/);
});
