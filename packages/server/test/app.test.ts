import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-srv-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };

test('health requires the token', async () => {
  const app = await make();
  expect((await app.inject({ url: '/api/health', headers: { host: '127.0.0.1' } })).statusCode).toBe(401);
  expect((await app.inject({ url: '/api/health', headers: { host: '127.0.0.1', authorization: 'Bearer falsch' } })).json()).toEqual({ error: 'unauthorized' });
  const ok = await app.inject({ url: '/api/health', headers: auth });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual({ ok: true, version: '0.0.0-test' });
});

test('rejects foreign host headers', async () => {
  const app = await make();
  const res = await app.inject({ url: '/api/health', headers: { ...auth, host: 'evil.example:1234' } });
  expect(res.statusCode).toBe(403);
  expect(res.json()).toEqual({ error: 'forbidden_host' });
});

test('serves static files without token but never the api', async () => {
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-static-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>mosaix</title>');
  const app = await make({ staticDir });
  const page = await app.inject({ url: '/', headers: { host: 'localhost:1234' } });
  expect(page.statusCode).toBe(200);
  expect(page.body).toContain('<title>mosaix</title>');
  expect((await app.inject({ url: '/api/books', headers: { host: 'localhost:1234' } })).statusCode).toBe(401);
});

test('allows the upload file name header in the dev preflight', async () => {
  const app = await make({ devOrigin: 'http://localhost:5173' });
  const pre = await app.inject({
    method: 'OPTIONS', url: '/api/books/privat/imports',
    headers: {
      host: '127.0.0.1:1234', origin: 'http://localhost:5173', 'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type,x-file-name',
    },
  });
  expect(pre.headers['access-control-allow-headers']).toContain('x-file-name');
});

test('answers CORS preflight only for the dev origin', async () => {
  const app = await make({ devOrigin: 'http://localhost:5173' });
  const pre = await app.inject({
    method: 'OPTIONS', url: '/api/health',
    headers: { host: '127.0.0.1:1234', origin: 'http://localhost:5173', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' },
  });
  expect(pre.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  const other = await app.inject({
    method: 'OPTIONS', url: '/api/health',
    headers: { host: '127.0.0.1:1234', origin: 'http://evil.example', 'access-control-request-method': 'GET' },
  });
  expect(other.headers['access-control-allow-origin']).toBeUndefined();
});
