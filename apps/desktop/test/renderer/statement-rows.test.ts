import { describe, expect, test } from 'vitest';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import {
  applyToSameParty, decide, effective, openCount, sameParty,
} from '../../src/renderer/src/statements/rowsModel';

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
    suggestion: { text: 'Bäckerei Test', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false,
    candidates: [],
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
});
