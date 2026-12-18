import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-books-')); });
const make = (extra = {}) => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test', ...extra });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });

test('book lifecycle over HTTP', async () => {
  const app = await make();
  expect((await req(app, 'GET', '/api/books')).json()).toEqual([]);
  const created = await req(app, 'POST', '/api/books', { name: 'Tresor', password: 'geheim123' });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toEqual({ id: 'tresor', name: 'Tresor', encrypted: true, open: true });
  expect((await req(app, 'POST', '/api/books', { name: 'tresor', password: null })).json()).toMatchObject({ error: 'duplicate_book' });
  expect((await req(app, 'POST', '/api/books/tresor/close')).statusCode).toBe(204);
  expect((await req(app, 'PUT', '/api/books/tresor/password', { password: null })).statusCode).toBe(409);
  const noPw = await req(app, 'POST', '/api/books/tresor/open', { password: null });
  expect([noPw.statusCode, noPw.json().error]).toEqual([423, 'password_required']);
  const wrong = await req(app, 'POST', '/api/books/tresor/open', { password: 'falsch123' });
  expect([wrong.statusCode, wrong.json().error]).toEqual([401, 'wrong_password']);
  expect((await req(app, 'POST', '/api/books/tresor/open', { password: 'geheim123' })).json().open).toBe(true);
  expect((await req(app, 'PUT', '/api/books/tresor/password', { password: null })).statusCode).toBe(204);
  expect((await req(app, 'GET', '/api/books')).json()[0].encrypted).toBe(false);
});

test('validates input', async () => {
  const app = await make();
  expect((await req(app, 'POST', '/api/books', { name: '', password: null })).json().error).toBe('invalid_request');
  expect((await req(app, 'POST', '/api/books', { name: 'A', password: 'kurz' })).json().error).toBe('invalid_password');
  expect((await req(app, 'POST', '/api/books', { name: 'A', password: null, extra: 1 })).statusCode).toBe(400);
  expect((await req(app, 'POST', '/api/books/gibtsnicht/open', { password: null })).statusCode).toBe(404);
});
