import { describe, expect, test } from 'vitest';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import {
  applyToSameParty, decide, effective, openCount, sameParty, toCommitDecisions,
} from '../../src/renderer/src/statements/rowsModel';
import type { Suggestion } from '@mosaix/core/suggestions';

const REWE: Suggestion = {
  text: 'REWE',
  textSource: { kind: 'excel', text: 'REWE' },
  categoryId: 5,
  categorySource: { kind: 'learned', count: 3 },
};

function row(key: string, overrides: Partial<StatementRow> = {}): StatementRow {
  return {
    key,
    bookingDate: '2026-03-02',
    valueDate: '2026-03-02',
    cents: -1250,
    counterparty: 'Bäckerei Test',
    counterpartyIban: null,
    operation: 'Lastschrift',
    purpose: 'Brot',
    rawText: 'Brot',
    previous: null,
    sourceId: null,
    text: 'Bäckerei Test',
    party: 'BAECKEREI TEST',
    suggestionsOff: false,
    suggestion: { text: 'Bäckerei Test', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false,
    candidates: [],
    containedIn: null,
    partners: [],
    booking: 'new',
    partner: null,
    open: [],
    ...overrides,
  };
}

function plan(rows: StatementRow[][]): StatementPlan {
  return {
    omitted: [],
    transferCategoryId: null,
    statements: rows.map((list, index) => ({
      iban: `DE0${index}`,
      name: `Konto ${index}`,
      fileName: `auszug-${index}.pdf`,
      from: '2026-03-01',
      to: '2026-03-31',
      account: index + 1,
      rows: list,
      duplicates: 0,
      gaps: [],
      stands: [],
    })),
  };
}

describe('statement rows model', () => {
  test('defaults come from the plan, open rows count until decided', () => {
    const open = row('a', { booking: null, open: ['booking'] });
    const linked = row('b', { booking: { link: 7 } });
    const p = plan([[open, linked]]);

    expect(effective(linked, undefined).booking).toEqual({ link: 7 });
    expect(openCount(p, {})).toBe(1);

    const decisions = decide(p, {}, 'a', { booking: 'new' });
    expect(effective(open, decisions.a).booking).toBe('new');
    expect(openCount(p, decisions)).toBe(0);
    expect(openCount(p, {})).toBe(1);
  });

  test('choosing a partner updates both sides and releases the old one', () => {
    const giro = row('giro', { booking: 'new', partner: null, open: ['partner'] });
    const savings = row('savings', { booking: 'new', partner: null, open: ['partner'] });
    const other = row('other', { booking: 'new', partner: 'savings', open: [] });
    const p = plan([[giro, other], [savings]]);

    // other hält savings bereits als Partner. Wahl von giro löst other.
    const start = { other: { partner: 'savings' }, savings: { partner: 'other' } };
    const next = decide(p, start, 'giro', { partner: 'savings' });

    expect(effective(giro, next.giro).partner).toBe('savings');
    expect(effective(savings, next.savings).partner).toBe('giro');
    expect(effective(other, next.other).partner).toBeNull();
    // Ausgangsdaten bleiben unverändert.
    expect(start.other.partner).toBe('savings');
  });

  test('skipping one side dissolves the pair', () => {
    const giro = row('giro', { booking: 'new', partner: 'savings' });
    const savings = row('savings', { booking: 'new', partner: 'giro' });
    const p = plan([[giro], [savings]]);

    const next = decide(p, {}, 'giro', { booking: 'skip' });

    expect(effective(giro, next.giro).booking).toBe('skip');
    expect(effective(giro, next.giro).partner).toBeNull();
    expect(effective(savings, next.savings).partner).toBeNull();
    expect(effective(savings, next.savings).booking).toBe('new');
  });

  test('applying to the same party leaves linked and skipped rows alone', () => {
    const source = row('src', { text: 'Kaffee Haus', booking: 'new' });
    const fresh = row('fresh', { text: 'kaffee haus', booking: 'new' });
    const linked = row('linked', { text: 'Kaffee Haus', booking: { link: 3 } });
    const skipped = row('skipped', { text: 'Kaffee Haus', booking: 'skip' });
    const p = plan([[source, fresh, linked, skipped]]);

    expect(sameParty(p, {}, 'src')).toEqual(['fresh']);

    const next = applyToSameParty(p, { src: { text: 'Café', categoryId: 5 } }, 'src');
    expect(effective(fresh, next.fresh)).toMatchObject({ text: 'Café', categoryId: 5 });
    expect(next.linked).toBeUndefined();
    expect(next.skipped).toBeUndefined();
  });

  test('a suggestion fills text and category until decided', () => {
    const r = row('a', { suggestion: REWE });
    const p = plan([[r]]);

    expect(effective(r, undefined)).toMatchObject({
      text: 'REWE', textSource: { kind: 'excel', text: 'REWE' },
      categoryId: 5, categorySource: { kind: 'learned', count: 3 }, transfer: false,
    });

    const next = decide(p, {}, 'a', { categoryId: 7 });
    expect(effective(r, next.a)).toMatchObject({ text: 'REWE', categoryId: 7, categorySource: null });
  });

  test('choosing no category beats the suggestion', () => {
    const r = row('a', { suggestion: REWE });
    const next = decide(plan([[r]]), {}, 'a', { categoryId: null });

    expect(effective(r, next.a)).toMatchObject({ categoryId: null, categorySource: null });
  });

  test('changing the text keeps the source of the category', () => {
    const r = row('a', { suggestion: REWE });
    const next = decide(plan([[r]]), {}, 'a', { text: 'Einkauf' });

    expect(effective(r, next.a)).toMatchObject({
      text: 'Einkauf', textSource: null, categoryId: 5, categorySource: { kind: 'learned', count: 3 },
    });
  });

  test('a transfer has no category suggestion, dissolving it brings it back', () => {
    const a = row('a', { ownTransfer: true, suggestion: REWE });
    const b = row('b', { ownTransfer: true });
    const p = plan([[a], [b]]);

    expect(effective(a, undefined)).toMatchObject({ transfer: true, categoryId: null, categorySource: null });

    const paired = decide(p, {}, 'a', { partner: 'b' });
    expect(effective(a, paired.a)).toMatchObject({ transfer: true, categoryId: null, categorySource: null });

    const dissolved = decide(p, paired, 'a', { partner: null });
    expect(effective(a, dissolved.a)).toMatchObject({ transfer: false, categoryId: 5, categorySource: { kind: 'learned', count: 3 } });
  });

  test('commit decisions carry what is shown', () => {
    const a = row('a', { suggestion: REWE });
    const b = row('b', { suggestion: { text: 'Kiosk', textSource: null, categoryId: null, categorySource: null } });
    const p = plan([[a, b]]);

    expect(toCommitDecisions(p, {})).toEqual({
      a: { text: 'REWE', categoryId: 5 },
      b: { text: 'Kiosk', categoryId: null },
    });
    // Ein gesetztes null bleibt "ohne Kategorie" und wird nicht durch den Vorschlag ersetzt.
    expect(toCommitDecisions(p, { a: { categoryId: null } }).a).toEqual({ text: 'REWE', categoryId: null });
  });

  test('commit decisions leave the category of a transfer to the server', () => {
    const a = row('a', { ownTransfer: true, suggestion: REWE });
    const b = row('b', { ownTransfer: true });
    const p = plan([[a], [b]]);

    const sent = toCommitDecisions(p, { a: { partner: 'b' }, b: { partner: 'a' } });
    expect(sent.a).toEqual({ partner: 'b', text: 'REWE' });
    expect(sent.a).not.toHaveProperty('categoryId');

    const chosen = toCommitDecisions(p, { a: { partner: 'b', categoryId: 7 }, b: { partner: 'a' } });
    expect(chosen.a).toMatchObject({ partner: 'b', categoryId: 7 });
  });

  test('a linked row sends no text, switched to new it sends the suggestion', () => {
    const a = row('a', { booking: { link: 3 }, suggestion: REWE });
    const p = plan([[a]]);

    expect(toCommitDecisions(p, {})).toEqual({});

    const next = decide(p, {}, 'a', { booking: 'new' });
    expect(toCommitDecisions(p, next).a).toEqual({ booking: 'new', text: 'REWE', categoryId: 5 });
  });

  test('same party goes by the key', () => {
    const a = row('a', { text: 'REWE Markt GmbH 4711', rawText: 'REWE Markt GmbH 4711', party: 'REWE MARKT' });
    const b = row('b', { text: 'REWE Markt GmbH 4712', rawText: 'REWE Markt GmbH 4712', party: 'REWE MARKT' });
    const c = row('c', { text: 'Brewer Bar', rawText: 'Brewer Bar', party: 'BREWER BAR' });
    const transfer = row('t', { text: 'REWE Markt GmbH 4713', rawText: 'REWE', party: 'REWE MARKT', ownTransfer: true });
    expect(sameParty(plan([[a, b, c, transfer]]), {}, 'a')).toEqual(['b']);

    // Ohne Schlüssel zählt der Text (Gegenpartei oder Vorgang) ohne Groß- und Kleinschreibung,
    // nicht die ganze Auszugszeile.
    const x = row('x', { party: '', text: 'Gehalt Juni', rawText: 'Gehalt Juni 1' });
    const y = row('y', { party: '', text: 'gehalt juni', rawText: 'Überweisung 2' });
    const z = row('z', { party: '', text: 'Gehalt Mai', rawText: 'Gehalt Juni 1' });
    expect(sameParty(plan([[x, y, z]]), {}, 'x')).toEqual(['y']);
  });
});
