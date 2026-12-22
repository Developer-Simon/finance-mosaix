import { describe, expect, test } from 'vitest';
import type { BookingCandidate, StatementPlan, StatementRow } from '@mosaix/core/statements';
import {
  canSelect, groupOf, groupParts, groupSum, makeGroup, openGroups, toCommitGroups,
} from '../../src/renderer/src/statements/groupsModel';
import type { Decisions } from '../../src/renderer/src/statements/rowsModel';
import type { Suggestion } from '@mosaix/core/suggestions';

const SUGGESTION: Suggestion = {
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
    counterparty: 'REWE Markt',
    counterpartyIban: null,
    operation: 'Lastschrift',
    purpose: 'Einkauf',
    rawText: 'Einkauf',
    previous: null,
    sourceId: null,
    text: 'REWE Markt',
    party: 'REWE MARKT',
    suggestionsOff: false,
    suggestion: SUGGESTION,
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

function plan(rows: StatementRow[]): StatementPlan {
  return {
    omitted: [],
    transferCategoryId: null,
    statements: [{
      iban: 'DE01',
      name: 'Girokonto',
      fileName: 'auszug.pdf',
      from: '2026-03-01',
      to: '2026-03-31',
      account: 1,
      rows,
      duplicates: 0,
      gaps: [],
      stands: [],
    }],
  };
}

function candidate(transactionId: number): BookingCandidate {
  return { transactionId, date: '2026-03-02', text: `Buchung ${transactionId}`, excelNr: null };
}

describe('statement groups model', () => {
  test('only new rows without a transfer can be selected', () => {
    const fresh = row('a');
    const skipped = row('b', { booking: 'skip' });
    const linked = row('c', { booking: { link: 9 } });
    const transfer = row('d', { partner: 'k-e' });
    const ownTransfer = row('e', { ownTransfer: true });

    expect(canSelect(fresh, undefined)).toBe(true);
    expect(canSelect(skipped, undefined)).toBe(false);
    expect(canSelect(linked, undefined)).toBe(false);
    expect(canSelect(transfer, undefined)).toBe(false);
    expect(canSelect(ownTransfer, undefined)).toBe(false);
    // Eine Entscheidung wirkt vor der Vorgabe: „neu“ macht eine verknüpfte Zeile auswählbar.
    expect(canSelect(linked, { booking: 'new' })).toBe(true);
  });

  test('a row with an open transfer question cannot be selected', () => {
    // Neu gebucht, aber die Gegenseite fehlt noch: in einer Gruppe ließe sich das nicht mehr klären.
    const openPartner = row('a', {
      partners: [{ key: 'b', iban: 'DE02', date: '2026-03-02', text: 'Umbuchung' }],
      open: ['partner'],
    });

    expect(canSelect(openPartner, undefined)).toBe(false);
    // Mit einer Entscheidung über die Gegenseite ist die Zeile wieder frei.
    expect(canSelect(openPartner, { partner: null })).toBe(true);
  });

  test('one candidate links, several stay open, taken ones drop out', () => {
    const a = row('a');
    const b = row('b');
    const p = plan([a, b]);

    const linked = makeGroup(p, {}, ['a'], [candidate(1)], new Set());
    expect(linked.booking).toEqual({ link: 1 });

    const open = makeGroup(p, {}, ['a'], [candidate(1), candidate(2)], new Set());
    expect(open.booking).toBeNull();
    expect(open.candidates.map((c) => c.transactionId)).toEqual([1, 2]);

    const dropped = makeGroup(p, {}, ['a'], [candidate(1), candidate(2)], new Set([1]));
    expect(dropped.booking).toEqual({ link: 2 });
    expect(dropped.candidates.map((c) => c.transactionId)).toEqual([2]);

    const none = makeGroup(p, {}, ['a'], [candidate(1)], new Set([1]));
    expect(none.booking).toBe('new');
    expect(none.candidates).toEqual([]);
  });

  test('the text comes from the largest row', () => {
    const small = row('a', { cents: -500 });
    const large = row('b', { cents: -9000 });
    const p = plan([small, large]);
    const decisions: Decisions = { b: { text: 'Wocheneinkauf' } };

    const group = makeGroup(p, decisions, ['a', 'b'], [], new Set());
    expect(group.text).toBe('Wocheneinkauf');
    expect(group.id).toBe(['a', 'b'].join('\n'));
    expect(groupSum(p, group)).toBe(-9500);

    const capped = makeGroup(p, {}, ['a', 'b'], [], new Set(), 'x'.repeat(250));
    expect(capped.text).toHaveLength(200);
  });

  test('counts categories including none', () => {
    const a = row('a');
    const b = row('b');
    const c = row('c');
    const p = plan([a, b, c]);
    const decisions: Decisions = {
      a: { categoryId: 5 },
      b: { categoryId: null },
      c: { categoryId: 7 },
    };

    const group = makeGroup(p, decisions, ['a', 'b', 'c'], [], new Set());
    expect(groupParts(p, decisions, group)).toBe(3);

    const sameCategory = makeGroup(p, { a: { categoryId: 5 }, b: { categoryId: 5 } }, ['a', 'b'], [], new Set());
    expect(groupParts(p, { a: { categoryId: 5 }, b: { categoryId: 5 } }, sameCategory)).toBe(1);
  });
});
