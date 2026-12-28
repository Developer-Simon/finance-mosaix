import { expect, test } from 'vitest';
import { PARSERS } from '../src/statements/parsers/index.ts';
import { raisin } from '../src/statements/parsers/raisin.ts';
import { readStatement } from '../src/statements/read.ts';
import type { Rejection } from '../src/statements/types.ts';
import { linesOf, mutate, pdf, rejectionOf } from './statement-fixtures.ts';

const OK60 = { bank: 'Beispiel Bank', contractRef: 'FDA_111_222_333_444', principalCents: 2_500_000, rateMilli: 3100, months: 60, start: '2025-12-04', maturity: '2030-12-04' };
const lines = () => linesOf('raisin', 'einlage-60-ok.items.json');
const changed = (find: string, replace: string) => {
  const l = lines();
  mutate(l, find, replace, find);
  return l;
};

test('reads exactly the contract data', async () => {
  const result = await readStatement(pdf('raisin', 'einlage-60-ok.pdf'));
  expect(result).toEqual({ ok: true, kind: 'confirmation', sha256: expect.any(String), confirmation: OK60 });
});

test('accepts a decimal comma in the rate and a maturity moved past a weekend', async () => {
  expect(await readStatement(pdf('raisin', 'einlage-12-ok.pdf'))).toMatchObject({
    confirmation: { rateMilli: 2750, months: 12, start: '2024-06-01', maturity: '2025-06-02' },
  });
});

test('rejects without contents', async () => {
  const reason = async (name: string) => (await readStatement(pdf('raisin', name)) as { rejection: Rejection }).rejection;
  expect(await reason('einlage-60-truncated.pdf')).toEqual({ reason: 'truncated', page: null, line: null });
  expect(await reason('einlage-60-term-mismatch.pdf')).toEqual({ reason: 'term_mismatch', page: 1, line: expect.any(Number) });
});

test.each([
  ['3.1 %', '3.1234 %'], ['3.1 %', 'variabel'], ['25.000,00', '0,00'], ['25.000,00', '-25.000,00'], ['60', '0'], ['60', '361'],
  ['04.12.2025', '31.02.2025'],
])('an unreadable value %s → %s is rejected with its line', (find, replace) => {
  expect(rejectionOf(() => raisin.parse(changed(find, replace)))).toMatchObject({ reason: 'unreadable_line', page: 1 });
});

test('up to 7 days between term and maturity are fine', () => {
  expect(raisin.parse(changed('04.12.2030', '11.12.2030')).maturity).toBe('2030-12-11');
  expect(rejectionOf(() => raisin.parse(changed('04.12.2030', '12.12.2030'))).reason).toBe('term_mismatch');
  expect(rejectionOf(() => raisin.parse(changed('04.12.2030', '03.12.2030'))).reason).toBe('term_mismatch');
});

test('a bank name that is not in the footer is rejected', () => {
  expect(rejectionOf(() => raisin.parse(changed('Beispiel Bank', 'Musterweg 7'))).reason).toBe('unreadable_line');
});

test('statements are still recognized by their own parsers', () => {
  expect(raisin.detect(lines())).toBe(true);
  expect(raisin.detect(linesOf('scalable', 'tagesgeld-2025-03-ok.items.json'))).toBe(false);
  expect(PARSERS.some((p) => p.detect(lines()))).toBe(false);
});
