import { describe, expect, test } from 'vitest';
import type { ConfirmationItem, ConfirmationPlan } from '@mosaix/core/statements';
import {
  choiceValue,
  choose,
  initialDrafts,
  toDecisions,
} from '../../src/renderer/src/statements/confirmationModel';

const item = (key: string, over: Partial<ConfirmationItem> = {}): ConfirmationItem => ({
  key,
  bank: 'Raisin Bank',
  principalCents: 2500000,
  rateMilli: 3100,
  months: 60,
  start: '2026-12-04',
  maturity: '2031-12-04',
  printedMaturity: null,
  known: null,
  name: 'Raisin 2031',
  mode: 'end',
  preset: { as: 'new' },
  ...over,
});

const plan: ConfirmationPlan = {
  items: [item('a'), item('b', { preset: { as: 'fill', depositId: 3 }, mode: null })],
  targets: [
    { depositId: 3, name: 'Tagesgeld Alt', terms: { principalCents: 2500000, rateMilli: 3100, start: '2026-12-04', months: 60, mode: 'compound' }, canSplit: false },
    { depositId: 4, name: 'Großes Festgeld', terms: null, canSplit: true },
  ],
};

describe('Bestätigungen: Entwurfsmodell', () => {
  test('initialDrafts übernimmt Vorschlag, Name und Zinsart', () => {
    const drafts = initialDrafts(plan);
    expect(drafts.a).toEqual({ as: 'new', depositId: null, name: 'Raisin 2031', mode: 'end', overwrite: false });
    expect(drafts.b).toEqual({ as: 'fill', depositId: 3, name: 'Raisin 2031', mode: null, overwrite: false });
  });

  test('choiceValue liefert den Schlüssel der Auswahl', () => {
    expect(choiceValue({ as: 'new', depositId: null, name: '', mode: null, overwrite: false })).toBe('new');
    expect(choiceValue({ as: 'skip', depositId: null, name: '', mode: null, overwrite: false })).toBe('skip');
    expect(choiceValue({ as: 'fill', depositId: 3, name: '', mode: null, overwrite: false })).toBe('fill:3');
    expect(choiceValue({ as: 'part', depositId: 4, name: '', mode: null, overwrite: false })).toBe('part:4');
  });

  test('fill übernimmt die Zinsart vorhandener Vertragsdaten und setzt overwrite zurück', () => {
    const start = { as: 'new', depositId: null, name: 'Raisin 2031', mode: null, overwrite: true } as const;
    const next = choose(plan, 'b', start, 'fill:3');
    expect(next).toEqual({ as: 'fill', depositId: 3, name: 'Raisin 2031', mode: 'compound', overwrite: false });
  });

  test('zurück zu new behält den eingegebenen Namen', () => {
    const filled = choose(plan, 'a', { as: 'new', depositId: null, name: 'Mein Name', mode: 'end', overwrite: false }, 'fill:3');
    const back = choose(plan, 'a', filled, 'new');
    expect(back.as).toBe('new');
    expect(back.name).toBe('Mein Name');
  });

  test('part nur für Ziele mit canSplit', () => {
    const draft = { as: 'new', depositId: null, name: 'Teil', mode: 'end', overwrite: false } as const;
    expect(choose(plan, 'a', draft, 'part:3')).toEqual(draft);
    expect(choose(plan, 'a', draft, 'part:4')).toEqual({ as: 'part', depositId: 4, name: 'Teil', mode: 'end', overwrite: false });
  });

  test('open zählt Karten ohne Name oder Zinsart, skip braucht nichts', () => {
    const drafts = initialDrafts(plan);
    expect(toDecisions(drafts).open).toBe(1);
    const skipped = { ...drafts, b: { ...drafts.b!, as: 'skip' as const } };
    const result = toDecisions(skipped);
    expect(result.open).toBe(0);
    expect(result.decisions).toEqual({ a: { as: 'new', name: 'Raisin 2031', mode: 'end' }, b: { as: 'skip' } });
  });

  test('new ohne Name zählt als offen', () => {
    const drafts = { a: { as: 'new' as const, depositId: null, name: '  ', mode: 'end' as const, overwrite: false } };
    expect(toDecisions(drafts)).toEqual({ decisions: {}, open: 1 });
  });
});
