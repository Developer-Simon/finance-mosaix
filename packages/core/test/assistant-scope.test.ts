import { expect, test } from 'vitest';
import { canSend, DEFAULT_SCOPE, grantConsent, hasConsent, readScope, writeScope } from '../src/assistant/scope';
import type { DataScope } from '../src/assistant/types';
import { freshDb } from './statement-helpers';

const setMeta = (db: ReturnType<typeof freshDb>, key: string, value: string) => {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
};

test('defaults: counterparty, purpose, direction on; amount, date, account and examples off', () => {
  expect(DEFAULT_SCOPE).toEqual({
    fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
    examples: false,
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
  expect(DEFAULT_SCOPE.fields.amount).toBe(false);
  expect(DEFAULT_SCOPE.examples).toBe(false);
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

test('canSend is false when only examples are on', () => {
  const none: DataScope = {
    fields: { counterparty: false, purpose: false, direction: false, amount: false, date: false, account: false },
    examples: true,
  };
  expect(canSend(none)).toBe(false);
  expect(canSend(DEFAULT_SCOPE)).toBe(true);
});
