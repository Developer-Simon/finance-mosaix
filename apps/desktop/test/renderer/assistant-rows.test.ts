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

const text = (categoryId?: number, value?: string) => ({
  ...(categoryId === undefined ? {} : { categoryId }), ...(value === undefined ? {} : { text: value }),
});
const map = (entries: Record<string, ReturnType<typeof text>>) => new Map(Object.entries(entries));
const first = (value: StatementPlan) => value.statements[0]!.rows[0]!.suggestion;
const fromAssistant = { kind: 'assistant' as const };
const rule = { text: 'Miete', textSource: { kind: 'rule' as const }, categoryId: 3, categorySource: { kind: 'rule' as const } };

describe('withAssistant', () => {
  test('sets text and category separately and keeps the given plan', () => {
    const value = plan([row('a')]);
    const before = structuredClone(value);
    expect(first(withAssistant(value, map({ a: text(2) }), categories, false))).toEqual({
      text: 'Bäckerei', textSource: null, categoryId: 2, categorySource: fromAssistant,
    });
    expect(first(withAssistant(value, map({ a: text(undefined, 'Brot') }), categories, false))).toEqual({
      text: 'Brot', textSource: fromAssistant, categoryId: null, categorySource: null,
    });
    expect(value).toEqual(before);
  });

  test('keeps a rule field unless rules are replaced', () => {
    const value = plan([row('a', { suggestion: rule })]);
    const both = map({ a: text(2, 'Brot') });
    expect(first(withAssistant(value, both, categories, false))).toEqual(rule);
    expect(first(withAssistant(value, both, categories, true))).toEqual({
      text: 'Brot', textSource: fromAssistant, categoryId: 2, categorySource: fromAssistant,
    });
  });

  test('a rule for one field leaves the other open', () => {
    const value = plan([row('a', { suggestion: { ...rule, textSource: null } })]);
    expect(first(withAssistant(value, map({ a: text(2, 'Brot') }), categories, false))).toEqual({
      text: 'Brot', textSource: fromAssistant, categoryId: 3, categorySource: { kind: 'rule' },
    });
  });

  test('ignores unknown keys and deleted categories, but keeps the text', () => {
    const value = plan([row('a')]);
    expect(withAssistant(value, map({ x: text(2), a: text(99) }), categories, false)).toEqual(value);
    expect(first(withAssistant(value, map({ a: text(99, 'Brot') }), categories, false))).toMatchObject({
      text: 'Brot', categoryId: null,
    });
  });
});

const learned = { text: 'Bäckerei', textSource: null, categoryId: 3, categorySource: { kind: 'learned' as const, count: 2 } };
const assistant = { text: 'Bäckerei', textSource: null, categoryId: 2, categorySource: fromAssistant };

describe('assistantRows', () => {
  // Name, Zeile, Entscheidung, ohne Kategorie: dabei und Anzahl, alle: dabei.
  test.each<[string, Partial<StatementRow>, RowDecision | undefined, boolean, number, boolean]>([
    ['without category', {}, undefined, true, 1, true],
    ['suggested by the assistant', { suggestion: assistant }, undefined, true, 0, true],
    ['learned', { suggestion: learned }, undefined, false, 0, true],
    ['from a rule', { suggestion: rule }, undefined, false, 0, true],
    ['no category chosen by hand', {}, { categoryId: null }, false, 0, true],
    ['category chosen by hand', {}, { categoryId: 2 }, false, 0, true],
    ['skipped', {}, { booking: 'skip' }, false, 0, false],
    ['linked', {}, { booking: { link: 7 } }, false, 0, false],
    ['open booking', { booking: null }, undefined, false, 0, false],
    ['transfer', { ownTransfer: true }, undefined, false, 0, false],
    ['suggestions off', { suggestionsOff: true }, undefined, false, 0, false],
    ['only the text changed', {}, { text: 'Brot' }, true, 1, true],
  ])('%s', (_name, overrides, decision, included, count, inAll) => {
    const value = plan([row('a', overrides)]);
    const decisions: Record<string, RowDecision> = decision ? { a: decision } : {};
    expect(assistantRows(value, decisions, 'uncategorised')).toEqual({ keys: included ? ['a'] : [], count });
    expect(assistantRows(value, decisions, 'all')).toEqual({ keys: inAll ? ['a'] : [], count: inAll ? 1 : 0 });
  });
});

describe('own choice wins', () => {
  test.each<[number | null]>([[2], [null]])('decision %s beats the suggestion', (choice) => {
    const shown = withAssistant(plan([row('a')]), map({ a: text(3, 'Brot') }), categories, false);
    const decision = { categoryId: choice, text: 'Eigen' };
    expect(toCommitDecisions(shown, { a: decision }).a).toEqual(decision);
  });

  test('without a decision the assistant text is booked', () => {
    const shown = withAssistant(plan([row('a')]), map({ a: text(undefined, 'Brot') }), categories, false);
    expect(toCommitDecisions(shown, {}).a!.text).toBe('Brot');
  });
});
