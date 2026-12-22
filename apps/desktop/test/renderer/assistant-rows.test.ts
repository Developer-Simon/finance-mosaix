import { describe, expect, test } from 'vitest';
import type { CategoryNode } from '@mosaix/core';
import type { RowDecision, StatementPlan, StatementRow } from '@mosaix/core/statements';
import { assistantRows, withAssistant } from '../../src/renderer/src/statements/assistantRows';
import { toCommitDecisions } from '../../src/renderer/src/statements/rowsModel';

const categories = [
  { id: 1, name: 'Haushalt', children: [{ id: 2, name: 'Lebensmittel', children: [] }] },
  { id: 3, name: 'Freizeit', children: [] },
] as unknown as CategoryNode[];

function row(key: string, overrides: Partial<StatementRow> = {}): StatementRow {
  return {
    key, bookingDate: '2026-03-02', valueDate: '2026-03-02', cents: -1250, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Lastschrift', purpose: 'Brot', rawText: 'Brot', previous: null,
    sourceId: null, text: 'Bäckerei', party: 'BAECKEREI', suggestionsOff: false,
    suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false, candidates: [], containedIn: null, partners: [], booking: 'new', partner: null, open: [],
    ...overrides,
  };
}

function plan(rows: StatementRow[]): StatementPlan {
  return {
    omitted: [],
    transferCategoryId: null,
    statements: [{
      iban: 'DE00', name: 'Girokonto', fileName: 'a.pdf', from: '2026-03-01', to: '2026-03-31',
      account: 3, rows, duplicates: 0, gaps: [], stands: [],
    }],
  };
}

describe('withAssistant', () => {
  test('sets category and source, keeps the text and the given plan', () => {
    const value = plan([row('a')]);
    const before = structuredClone(value);
    const shown = withAssistant(value, new Map([['a', 2]]), categories);
    expect(shown.statements[0]!.rows[0]!.suggestion).toEqual({
      text: 'Bäckerei', textSource: null, categoryId: 2, categorySource: { kind: 'assistant' },
    });
    expect(value).toEqual(before);
  });

  test('ignores unknown keys and deleted categories', () => {
    const value = plan([row('a')]);
    expect(withAssistant(value, new Map([['x', 2], ['a', 99]]), categories)).toEqual(value);
  });
});

const learned = { text: 'Bäckerei', textSource: null, categoryId: 3, categorySource: { kind: 'learned' as const, count: 2 } };
const assistant = { text: 'Bäckerei', textSource: null, categoryId: 2, categorySource: { kind: 'assistant' as const } };

describe('assistantRows', () => {
  test.each<[string, Partial<StatementRow>, RowDecision | undefined, boolean, number]>([
    ['without category', {}, undefined, true, 1],
    ['suggested by the assistant', { suggestion: assistant }, undefined, true, 0],
    ['learned', { suggestion: learned }, undefined, false, 0],
    ['no category chosen by hand', {}, { categoryId: null }, false, 0],
    ['skipped', {}, { booking: 'skip' }, false, 0],
    ['linked', {}, { booking: { link: 7 } }, false, 0],
    ['transfer', { ownTransfer: true }, undefined, false, 0],
    ['suggestions off', { suggestionsOff: true }, undefined, false, 0],
    ['only the text changed', {}, { text: 'Brot' }, true, 1],
  ])('%s', (_name, overrides, decision, included, withoutCategory) => {
    const value = plan([row('a', overrides)]);
    expect(assistantRows(value, decision ? { a: decision } : {})).toEqual({
      keys: included ? ['a'] : [],
      withoutCategory,
    });
  });
});

describe('own choice wins', () => {
  test.each<[number | null]>([[2], [null]])('decision %s beats the suggestion', (choice) => {
    const shown = withAssistant(plan([row('a')]), new Map([['a', 3]]), categories);
    expect(toCommitDecisions(shown, { a: { categoryId: choice } }).a!.categoryId).toBe(choice);
  });
});
