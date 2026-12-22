import { expect, test } from 'vitest';
import { scopeSample } from '../src/assistant/sample';
import type { AttachedRow, DataScope } from '../src/assistant/types';

const row = (over: Partial<AttachedRow> = {}): AttachedRow => ({
  key: 'DE89370400440532013000|a|0', counterparty: 'Bäckerei', operation: 'Kartenzahlung', purpose: 'Kaffee',
  cents: -350, date: '2025-03-05', accountName: 'Girokonto', mergedText: false, ...over,
});

const scope = (over: Partial<DataScope['fields']> = {}): DataScope => ({
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false, ...over },
  examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
});

test('scopeSample without rows is empty', () => {
  expect(scopeSample([], scope())).toEqual({ count: 0, withheld: 0, sample: null });
});

test('scopeSample counts rows and takes the first one as sample', () => {
  const result = scopeSample([row({ key: 'k1' }), row({ key: 'k2', counterparty: 'Zweite' })], scope());
  expect(result.count).toBe(2);
  expect(result.sample?.ref).toBe('u1');
});

test('scopeSample masks an IBAN in the purpose', () => {
  const result = scopeSample([row({ purpose: 'Miete DE89 3704 0044 0532 0130 00' })], scope());
  expect(result.sample?.purpose).toContain('•••');
  expect(result.sample?.purpose).not.toContain('DE89');
});

test('scopeSample withholds the counterparty of a merged row when only one of both is released', () => {
  const result = scopeSample([row({ mergedText: true })], scope({ purpose: false }));
  expect(result.withheld).toBe(1);
  expect(result.sample?.counterparty).toBeUndefined();
});
