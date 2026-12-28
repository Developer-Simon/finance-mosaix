import { expect, test, vi } from 'vitest';
import { createApi } from '../../src/renderer/src/api/client';

function setup() {
  const fetchFn = vi.fn(async () => new Response(JSON.stringify({ created: [], updated: [], deleted: [], canUndo: false, canRedo: false }), { status: 200 }));
  const api = createApi({ apiBase: 'http://127.0.0.1:1', token: 'tok' }, fetchFn as unknown as typeof fetch);
  const last = () => fetchFn.mock.calls.at(-1)! as unknown as [string, RequestInit];
  return { api, last };
}

test('transactions builds the query string', async () => {
  const { api, last } = setup();
  await api.ledger('privat').transactions({ month: '2026-06', q: 'a b' });
  const [url, init] = last();
  expect(url).toBe('http://127.0.0.1:1/api/books/privat/transactions?month=2026-06&q=a+b');
  expect(init.method).toBe('GET');
});

test('batch posts the ops', async () => {
  const { api, last } = setup();
  const ops = [{ type: 'delete' as const, id: 3 }];
  await api.ledger('privat').batch(ops);
  const [url, init] = last();
  expect(url).toBe('http://127.0.0.1:1/api/books/privat/transactions/batch');
  expect(init.method).toBe('POST');
  expect(init.body).toBe(JSON.stringify({ ops }));
});

test('createAccount posts the account and its bank account', async () => {
  const { api, last } = setup();
  const input = { name: 'Giro', bank: { iban: null, institution: 'Sparkasse', kind: 'giro' as const } };
  await api.ledger('privat').createAccount(input);
  const [url, init] = last();
  expect(url).toBe('http://127.0.0.1:1/api/books/privat/accounts');
  expect(init.method).toBe('POST');
  expect(init.body).toBe(JSON.stringify(input));
});

test('mergeCategory posts the target', async () => {
  const { api, last } = setup();
  await api.ledger('privat').mergeCategory(5, 7);
  const [url, init] = last();
  expect(url).toBe('http://127.0.0.1:1/api/books/privat/categories/5/merge');
  expect(init.method).toBe('POST');
  expect(init.body).toBe(JSON.stringify({ targetId: 7 }));
});

test('undo, redo and history use their routes', async () => {
  const { api, last } = setup();
  const ledger = api.ledger('privat');
  await ledger.undo();
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/undo');
  await ledger.redo();
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/redo');
  await ledger.history();
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/history');
});

test('rule calls use the right method, path and body', async () => {
  const { api, last } = setup();
  const ledger = api.ledger('privat');
  const input = { kind: 'contains' as const, pattern: 'REWE', text: null, categoryId: 5 };

  await ledger.suggestionRules();
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/suggestion-rules');
  expect(last()[1].method).toBe('GET');

  await ledger.createSuggestionRule(input);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/suggestion-rules');
  expect(last()[1].method).toBe('POST');
  expect(last()[1].body).toBe(JSON.stringify(input));

  await ledger.updateSuggestionRule(4, input);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/suggestion-rules/4');
  expect(last()[1].method).toBe('PUT');
  expect(last()[1].body).toBe(JSON.stringify(input));

  await ledger.deleteSuggestionRule(4);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/suggestion-rules/4');
  expect(last()[1].method).toBe('DELETE');

  await ledger.disableSuggestions('ACME Versand GmbH');
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/suggestion-rules/disabled');
  expect(last()[1].method).toBe('POST');
  expect(last()[1].body).toBe(JSON.stringify({ key: 'ACME Versand GmbH' }));
});

test('duplicate calls use the right method, path and body', async () => {
  const { api, last } = setup();
  const ledger = api.ledger('privat');
  await ledger.duplicateCheck([3, 4]);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/transactions/duplicate-check');
  expect(last()[1].method).toBe('POST');
  expect(last()[1].body).toBe(JSON.stringify({ ids: [3, 4] }));
  await ledger.duplicateCandidates(3);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/transactions/3/duplicate-candidates');
  expect(last()[1].method).toBe('GET');
  const choice = { date: 0 as const, account: 1 as const, amount: 0 as const, text: 1 as const, category: 0 as const };
  await ledger.mergeDuplicate([3, 4], choice);
  expect(last()[0]).toBe('http://127.0.0.1:1/api/books/privat/transactions/merge-duplicate');
  expect(last()[1].method).toBe('POST');
  expect(last()[1].body).toBe(JSON.stringify({ ids: [3, 4], choice }));
});
