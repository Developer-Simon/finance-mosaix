import { expect, test } from 'vitest';
import { canSend, DEFAULT_SCOPE, grantConsent, hasConsent, readObscure, readScope, writeObscure, writeScope } from '../src/assistant/scope';
import type { DataScope } from '../src/assistant/types';
import { freshDb } from './statement-helpers';

const setMeta = (db: ReturnType<typeof freshDb>, key: string, value: string) => {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
};

test('defaults: counterparty, purpose, direction on; amount, date, account and examples off', () => {
  expect(DEFAULT_SCOPE).toEqual({
    fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
    examples: false,
    examplesMonths: 12,
    rows: 'uncategorised',
    replaceRules: false,
    memory: true,
  });
});

test('an empty database reads the defaults', () => {
  expect(readScope(freshDb())).toEqual(DEFAULT_SCOPE);
});

test('writing and reading gives the same scope', () => {
  const db = freshDb();
  const scope: DataScope = {
    fields: { counterparty: false, purpose: true, direction: false, amount: true, date: true, account: true },
    examples: true,
    examplesMonths: 3,
    rows: 'all',
    replaceRules: true,
    memory: false,
  };
  writeScope(db, scope);
  expect(readScope(db)).toEqual(scope);
});

test('broken, non-object or incomplete scope entries read the defaults', () => {
  const db = freshDb();
  const incomplete = { fields: { counterparty: true, purpose: true, direction: true, date: true, account: true }, examples: false };
  for (const value of ['{kaputt', '[]', 'null', JSON.stringify(incomplete)]) {
    setMeta(db, 'assistant_scope', value);
    expect(readScope(db)).toEqual(DEFAULT_SCOPE);
  }
});

test('changing the read result does not change DEFAULT_SCOPE', () => {
  const db = freshDb();
  const scope = readScope(db);
  scope.fields.amount = true;
  scope.examples = true;
  scope.rows = 'all';
  expect(DEFAULT_SCOPE.fields.amount).toBe(false);
  expect(DEFAULT_SCOPE.examples).toBe(false);
  expect(DEFAULT_SCOPE.rows).toBe('uncategorised');
});

test('readScope keeps stored releases without the new values', () => {
  const db = freshDb();
  setMeta(db, 'assistant_scope', JSON.stringify({
    fields: { counterparty: true, purpose: true, direction: true, amount: true, date: false, account: false },
    examples: true,
  }));
  const scope = readScope(db);
  expect(scope.fields.amount).toBe(true);
  expect(scope.examples).toBe(true);
  expect(scope.examplesMonths).toBe(12);
  expect(scope.rows).toBe('uncategorised');
  expect(scope.replaceRules).toBe(false);
  expect(scope.memory).toBe(true);
});

test('memory is read as stored and a stored off stays off', () => {
  const db = freshDb();
  writeScope(db, { ...DEFAULT_SCOPE, memory: false });
  expect(readScope(db).memory).toBe(false);
});

test('invalid new values fall back one by one', () => {
  const db = freshDb();
  setMeta(db, 'assistant_scope', JSON.stringify({
    fields: { counterparty: false, purpose: true, direction: true, amount: true, date: false, account: false },
    examples: true,
    examplesMonths: 7,
    rows: 'x',
    replaceRules: 'ja',
    memory: 'ja',
  }));
  const scope = readScope(db);
  expect(scope.memory).toBe(true);
  expect(scope.examplesMonths).toBe(12);
  expect(scope.rows).toBe('uncategorised');
  expect(scope.replaceRules).toBe(false);
  expect(scope.fields).toEqual({ counterparty: false, purpose: true, direction: true, amount: true, date: false, account: false });
  expect(scope.examples).toBe(true);
});

test('null as examplesMonths means all months and is kept', () => {
  const db = freshDb();
  writeScope(db, { ...DEFAULT_SCOPE, examplesMonths: null });
  expect(readScope(db).examplesMonths).toBeNull();
});

test('consent for mcp does not apply to ollama', () => {
  const db = freshDb();
  grantConsent(db, 'mcp');
  expect(hasConsent(db, 'mcp')).toBe(true);
  expect(hasConsent(db, 'ollama')).toBe(false);
});

test('broken consent entry counts as no consent and grantConsent repairs it', () => {
  const db = freshDb();
  setMeta(db, 'assistant_consent', '{kaputt');
  expect(hasConsent(db, 'mcp')).toBe(false);
  grantConsent(db, 'mcp');
  expect(hasConsent(db, 'mcp')).toBe(true);
});

test('message consent does not grant the rows level', () => {
  const db = freshDb();
  grantConsent(db, 'mcp', 'message');
  expect(hasConsent(db, 'mcp', 'message')).toBe(true);
  expect(hasConsent(db, 'mcp')).toBe(false);
  expect(hasConsent(db, 'mcp', 'rows')).toBe(false);
});

test('an old consent entry grants both levels', () => {
  const db = freshDb();
  setMeta(db, 'assistant_consent', '["mcp"]');
  expect(hasConsent(db, 'mcp', 'message')).toBe(true);
  expect(hasConsent(db, 'mcp')).toBe(true);
});

test('canSend is false when only examples are on', () => {
  const none: DataScope = {
    ...DEFAULT_SCOPE,
    fields: { counterparty: false, purpose: false, direction: false, amount: false, date: false, account: false },
    examples: true,
  };
  expect(canSend(none)).toBe(false);
  expect(canSend(DEFAULT_SCOPE)).toBe(true);
});

test('balances consent: the old entry for the connector does not grant it', () => {
  const db = freshDb();
  setMeta(db, 'assistant_consent', JSON.stringify(['mcp']));
  expect(hasConsent(db, 'mcp', 'balances')).toBe(false);
  expect(hasConsent(db, 'mcp', 'message')).toBe(true);
});

test('balances consent grants the message level, not the rows level', () => {
  const db = freshDb();
  grantConsent(db, 'mcp', 'balances');
  expect(hasConsent(db, 'mcp', 'balances')).toBe(true);
  expect(hasConsent(db, 'mcp', 'message')).toBe(true);
  expect(hasConsent(db, 'mcp', 'rows')).toBe(false);
});

test('the obscure switch is off by default and keeps its value', () => {
  const db = freshDb();
  expect(readObscure(db)).toBe(false);
  writeObscure(db, true);
  expect(readObscure(db)).toBe(true);
  writeObscure(db, false);
  expect(readObscure(db)).toBe(false);
});
