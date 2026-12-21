import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import type { anonymizeStatement } from '@mosaix/anonymize';
import { checkHealth, smokeAnonymize, smokeBook, smokeStatement } from '../src/main/smoke';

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
