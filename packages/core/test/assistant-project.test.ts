import { expect, test } from 'vitest';
import { projectRows, withheldCount } from '../src/assistant/project';
import type { AttachedRow, DataScope, ScopeField } from '../src/assistant/types';

const row: AttachedRow = {
  key: 'DE89370400440532013000|fp|0', counterparty: 'MARK-PARTY', operation: 'MARK-OP', purpose: 'MARK-PURPOSE',
  cents: -98765, date: '2031-07-09', accountName: 'MARK-ACCOUNT', mergedText: false,
};
const MARKER: Record<ScopeField, string[]> = {
  counterparty: ['MARK-PARTY'], purpose: ['MARK-PURPOSE', 'MARK-OP'], direction: ['"out"'],
  amount: ['987.65'], date: ['2031-07-09'], account: ['MARK-ACCOUNT'],
};
const FIELDS = Object.keys(MARKER) as ScopeField[];

const allOn: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: true, date: true, account: true },
  examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
};

test('only released fields leave, for all 64 combinations', () => {
  for (let bits = 0; bits < 64; bits++) {
    const fields = Object.fromEntries(FIELDS.map((f, i) => [f, (bits & (1 << i)) !== 0])) as DataScope['fields'];
    const json = JSON.stringify(projectRows([row], { fields, examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true }));
    for (const f of FIELDS) for (const m of MARKER[f]) expect(json.includes(m), `${f} ${bits}`).toBe(fields[f]);
    expect(json).not.toContain('DE89');
    expect(json).not.toContain('-987');
  }
});

test('ohne Gegenpartei fehlt der Schlüssel counterparty und der Vorgang landet nicht dort', () => {
  const out = projectRows([{ ...row, counterparty: null }], allOn);
  expect(out[0]).not.toHaveProperty('counterparty');
  expect(out[0]?.purpose).toContain('MARK-OP');
});

test('mergedText nur mit Gegenpartei: MARK-PARTY fehlt, withheldCount ist 1', () => {
  const merged = { ...row, mergedText: true };
  const scope: DataScope = { ...allOn, fields: { ...allOn.fields, purpose: false } };
  const json = JSON.stringify(projectRows([merged], scope));
  expect(json).not.toContain('MARK-PARTY');
  expect(withheldCount([merged], scope)).toBe(1);
});

test('mergedText nur mit Zweck: MARK-PARTY fehlt, withheldCount ist 1', () => {
  const merged = { ...row, mergedText: true };
  const scope: DataScope = { ...allOn, fields: { ...allOn.fields, counterparty: false } };
  const json = JSON.stringify(projectRows([merged], scope));
  expect(json).not.toContain('MARK-PARTY');
  expect(withheldCount([merged], scope)).toBe(1);
});

test('mergedText mit beiden Angaben: MARK-PARTY vorhanden, withheldCount ist 0', () => {
  const merged = { ...row, mergedText: true };
  const json = JSON.stringify(projectRows([merged], allOn));
  expect(json).toContain('MARK-PARTY');
  expect(withheldCount([merged], allOn)).toBe(0);
});

test('zwei Zeilen bekommen die Kürzel u1 und u2', () => {
  const out = projectRows([row, { ...row, key: 'x|fp|1' }], allOn);
  expect(out.map((t) => t.ref)).toEqual(['u1', 'u2']);
});

test('IBAN in Gegenpartei, Zweck und Kontoname wird zu •••', () => {
  const iban = 'DE89370400440532013000';
  const leaky: AttachedRow = {
    ...row, counterparty: iban, purpose: `Miete ${iban}`, accountName: iban, mergedText: false,
  };
  const json = JSON.stringify(projectRows([leaky], allOn));
  expect(json).not.toContain('DE89');
  expect(json).toContain('•••');
  expect(json.match(/•••/g)?.length).toBe(3);
});
