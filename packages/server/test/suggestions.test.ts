import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { BookRegistry } from '@mosaix/core';
import { beforeEach, expect, test } from 'vitest';
import { buildServer } from '../src/app';

const TOKEN = 'a'.repeat(64);
let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-rules-')); });
const make = () => buildServer({ registry: new BookRegistry(dataDir), token: TOKEN, version: '0.0.0-test' });
const auth = { authorization: `Bearer ${TOKEN}`, host: '127.0.0.1:1234' };
const req = (app: FastifyInstance, method: string, url: string, payload?: object) => app.inject({ method: method as 'GET', url, headers: auth, payload });
const book = async (app: FastifyInstance) => (await req(app, 'POST', '/api/books', { name: 'Privat', password: null })).json().id;

test('rules can be created, changed, listed and deleted', async () => {
  const app = await make();
  const id = await book(app);
  const cats = (await req(app, 'GET', `/api/books/${id}/categories`)).json();
  const lebensmittel = cats.find((c: any) => c.name === 'Wohnen & Leben').children.find((c: any) => c.name === 'Lebensmittel').id;

  const created = await req(app, 'POST', `/api/books/${id}/suggestion-rules`, { kind: 'contains', pattern: 'REWE', text: null, categoryId: lebensmittel });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toEqual({ id: expect.any(Number), kind: 'contains', pattern: 'REWE', text: null, categoryId: lebensmittel });
  const ruleId = created.json().id;

  const listed = (await req(app, 'GET', `/api/books/${id}/suggestion-rules`)).json();
  expect(listed.rules).toEqual([{ id: ruleId, kind: 'contains', pattern: 'REWE', text: null, categoryId: lebensmittel }]);
  expect(listed.disabled).toEqual([]);
  expect(Array.isArray(listed.learned)).toBe(true);

  const changed = await req(app, 'PUT', `/api/books/${id}/suggestion-rules/${ruleId}`, { kind: 'exact', pattern: 'REWE MARKT', text: 'Einkauf', categoryId: null });
  expect(changed.statusCode).toBe(200);
  expect(changed.json()).toEqual({ id: ruleId, kind: 'exact', pattern: 'REWE MARKT', text: 'Einkauf', categoryId: null });
  expect((await req(app, 'GET', `/api/books/${id}/suggestion-rules`)).json().rules).toEqual([
    { id: ruleId, kind: 'exact', pattern: 'REWE MARKT', text: 'Einkauf', categoryId: null },
  ]);

  const deleted = await req(app, 'DELETE', `/api/books/${id}/suggestion-rules/${ruleId}`);
  expect(deleted.statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/suggestion-rules`)).json().rules).toEqual([]);
});

test('a party can be disabled and enabled again', async () => {
  const app = await make();
  const id = await book(app);

  const off = await req(app, 'POST', `/api/books/${id}/suggestion-rules/disabled`, { key: 'ACME Versand GmbH' });
  expect(off.statusCode).toBe(201);
  expect(off.json()).toEqual({ id: expect.any(Number), key: expect.any(String) });
  const offId = off.json().id;

  const listed = (await req(app, 'GET', `/api/books/${id}/suggestion-rules`)).json();
  expect(listed.disabled).toEqual([{ id: offId, key: off.json().key }]);

  // Ein zweites Abschalten liefert denselben Eintrag.
  const again = await req(app, 'POST', `/api/books/${id}/suggestion-rules/disabled`, { key: 'ACME Versand GmbH' });
  expect(again.json()).toEqual(off.json());

  // Löschen schaltet die Gegenpartei wieder ein.
  expect((await req(app, 'DELETE', `/api/books/${id}/suggestion-rules/${offId}`)).statusCode).toBe(204);
  expect((await req(app, 'GET', `/api/books/${id}/suggestion-rules`)).json().disabled).toEqual([]);
});

test('answers 400 invalid_rule, 409 duplicate_name and 404 for an unknown rule', async () => {
  const app = await make();
  const id = await book(app);

  const empty = await req(app, 'POST', `/api/books/${id}/suggestion-rules`, { kind: 'contains', pattern: '   ', text: null, categoryId: null });
  expect(empty.statusCode).toBe(400);
  expect(empty.json()).toMatchObject({ error: 'invalid_rule' });

  const noAction = await req(app, 'POST', `/api/books/${id}/suggestion-rules`, { kind: 'contains', pattern: 'REWE', text: null, categoryId: null });
  expect(noAction.statusCode).toBe(400);
  expect(noAction.json()).toMatchObject({ error: 'invalid_rule' });

  expect((await req(app, 'POST', `/api/books/${id}/suggestion-rules`, { kind: 'contains', pattern: 'REWE', text: 'Einkauf', categoryId: null })).statusCode).toBe(201);
  const dup = await req(app, 'POST', `/api/books/${id}/suggestion-rules`, { kind: 'contains', pattern: 'rewe', text: 'Anders', categoryId: null });
  expect(dup.statusCode).toBe(409);
  expect(dup.json()).toMatchObject({ error: 'duplicate_name' });

  const putMissing = await req(app, 'PUT', `/api/books/${id}/suggestion-rules/9999`, { kind: 'contains', pattern: 'ALDI', text: 'Einkauf', categoryId: null });
  expect(putMissing.statusCode).toBe(404);
  expect(putMissing.json()).toMatchObject({ error: 'not_found' });

  const delMissing = await req(app, 'DELETE', `/api/books/${id}/suggestion-rules/9999`);
  expect(delMissing.statusCode).toBe(404);
  expect(delMissing.json()).toMatchObject({ error: 'not_found' });
});
