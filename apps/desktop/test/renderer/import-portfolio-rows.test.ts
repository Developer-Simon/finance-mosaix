import { expect, test } from 'vitest';
import type { PositionReview, PriceRow, PortfolioReview, QuantityRow } from '../../src/renderer/src/api/imports';
import { bulkPortfolio, duplicateBooking, isOpen, openCount } from '../../src/renderer/src/import/portfolioRows';

const evidence = (ref: number) => ({ ref, date: '2026-03-05', text: 'Kauf', cents: -10_000 });

function quantity(key: string, over: Partial<QuantityRow> = {}): QuantityRow {
  return {
    key, month: '2026-03', side: 'buy', from: 0, to: 10, rest: 10,
    priceMicro: 1_000_000, amountCents: 10_000, evidence: [], note: null,
    defaultAction: null, allowed: [], ...over,
  };
}

function price(key: string, over: Partial<PriceRow> = {}): PriceRow {
  return {
    key, month: '2026-03', status: 'conflict', excelMicro: 1_100_000, appMicro: 1_000_000,
    defaultAction: null, allowed: ['take_excel', 'keep_app'], ...over,
  };
}

function position(id: string, over: Partial<PositionReview> = {}): PositionReview {
  return { id, name: `Position ${id}`, opening: null, openingMove: null, quantities: [], prices: [], problem: null, ...over };
}

function review(positions: PositionReview[]): PortfolioReview {
  return { positions, trades: 0, prices: 0 };
}

test('bulkPortfolio estimate: Zeile ohne Beleg wird geschätzt, wenn erlaubt', () => {
  const r = review([position('a', { quantities: [quantity('q1', { allowed: ['estimate', 'leave'] })] })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({ q1: 'estimate' });
});

test('bulkPortfolio estimate: Zeile ohne Beleg und ohne erlaubte Schätzung bleibt unberührt', () => {
  const r = review([position('a', { quantities: [quantity('q1', { amountCents: null, allowed: ['leave'] })] })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({});
});

test('bulkPortfolio estimate: genau ein vorausgewählter Beleg wird genommen', () => {
  const r = review([position('a', {
    quantities: [quantity('q1', { evidence: [evidence(7)], defaultAction: 'booking:7', allowed: ['booking:7', 'estimate', 'leave'] })],
  })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({ q1: 'booking:7' });
});

test('bulkPortfolio estimate: ein Beleg ohne Vorauswahl bleibt unberührt', () => {
  const r = review([position('a', {
    quantities: [quantity('q1', { evidence: [evidence(7)], defaultAction: null, allowed: ['booking:7', 'estimate', 'leave'] })],
  })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({});
});

test('bulkPortfolio estimate: mehrere Belege bleiben unberührt', () => {
  const r = review([position('a', {
    quantities: [quantity('q1', {
      evidence: [evidence(7), evidence(8)], defaultAction: null, allowed: ['booking:7', 'booking:8', 'estimate', 'leave'],
    })],
  })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({});
});

test('bulkPortfolio estimate: left, bridge und maybe_sold bleiben unberührt', () => {
  const r = review([position('a', {
    quantities: [
      quantity('left', { note: 'left', defaultAction: 'leave', allowed: ['estimate', 'leave'] }),
      quantity('bridge', { note: 'bridge', defaultAction: 'estimate', allowed: ['estimate'] }),
      quantity('maybe', { note: 'maybe_sold', defaultAction: 'leave', evidence: [evidence(9)], allowed: ['booking:9', 'estimate', 'leave'] }),
    ],
  })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({});
});

test('bulkPortfolio estimate: Kurse und openingMove bleiben unberührt', () => {
  const r = review([position('a', {
    openingMove: { key: 'pf-open:a', from: '2025-01', to: '2026-01', allowed: ['reset', 'keep'] },
    prices: [price('p1')],
  })]);
  expect(bulkPortfolio(r, 'estimate')).toEqual({});
});

test('bulkPortfolio leave: alle Zeilen mit erlaubtem leave, auch mit mehreren Belegen', () => {
  const r = review([position('a', {
    quantities: [
      quantity('q1', { allowed: ['estimate', 'leave'] }),
      quantity('q2', { evidence: [evidence(7), evidence(8)], allowed: ['booking:7', 'booking:8', 'leave'] }),
      quantity('q3', { amountCents: null, allowed: ['leave'] }),
    ],
  })]);
  expect(bulkPortfolio(r, 'leave')).toEqual({ q1: 'leave', q2: 'leave', q3: 'leave' });
});

test('bulkPortfolio leave: left, bridge und maybe_sold bleiben unberührt', () => {
  const r = review([position('a', {
    quantities: [
      quantity('left', { note: 'left', defaultAction: 'leave', allowed: ['leave'] }),
      quantity('bridge', { note: 'bridge', defaultAction: 'estimate', allowed: ['estimate'] }),
      quantity('maybe', { note: 'maybe_sold', defaultAction: 'leave', allowed: ['leave'] }),
    ],
  })]);
  expect(bulkPortfolio(r, 'leave')).toEqual({});
});

test('bulkPortfolio leave: Kurse und openingMove bleiben unberührt', () => {
  const r = review([position('a', {
    openingMove: { key: 'pf-open:a', from: '2025-01', to: '2026-01', allowed: ['reset', 'keep'] },
    prices: [price('p1')],
  })]);
  expect(bulkPortfolio(r, 'leave')).toEqual({});
});

test('isOpen: Stückzahl ohne Vorgabe und ohne Entscheidung ist offen, mit erlaubter Entscheidung nicht', () => {
  const row = quantity('q1', { allowed: ['estimate', 'leave'] });
  expect(isOpen(row, {})).toBe(true);
  expect(isOpen(row, { q1: 'leave' })).toBe(false);
});

test('isOpen: eine nicht erlaubte Entscheidung zählt als fehlend', () => {
  const row = quantity('q1', { allowed: ['estimate', 'leave'] });
  expect(isOpen(row, { q1: 'booking:7' })).toBe(true);
});

test('isOpen: Zeile mit Vorgabe ist nicht offen', () => {
  expect(isOpen(quantity('q1', { defaultAction: 'leave', allowed: ['leave'] }), {})).toBe(false);
});

test('isOpen: unveränderter Kurs mit Vorgabe keep_app ist nicht offen', () => {
  expect(isOpen(price('p1', { status: 'unchanged', defaultAction: 'keep_app', allowed: ['keep_app'] }), {})).toBe(false);
});

test('isOpen: Preiskonflikt ist offen, bis entschieden wird', () => {
  const row = price('p1');
  expect(isOpen(row, {})).toBe(true);
  expect(isOpen(row, { p1: 'take_excel' })).toBe(false);
});

test('openCount zählt offene Stückzahlen, Preiskonflikte und openingMove', () => {
  const r = review([
    position('a', {
      openingMove: { key: 'pf-open:a', from: '2025-01', to: '2026-01', allowed: ['reset', 'keep'] },
      quantities: [
        quantity('q1', { allowed: ['estimate', 'leave'] }),
        quantity('q2', { defaultAction: 'leave', allowed: ['leave'] }),
      ],
      prices: [price('p1'), price('p2', { status: 'new', defaultAction: 'take_excel' })],
    }),
    position('b', { quantities: [quantity('q3', { allowed: ['leave'] })] }),
  ]);
  expect(openCount(r, {})).toBe(4);
  expect(openCount(r, { 'pf-open:a': 'keep', q1: 'leave', p1: 'keep_app' })).toBe(1);
});

test('duplicateBooking: dieselbe Buchung als Entscheidung in zwei Zeilen ist doppelt', () => {
  const r = review([position('a', {
    quantities: [
      quantity('q1', { evidence: [evidence(7)], allowed: ['booking:7', 'leave'] }),
      quantity('q2', { evidence: [evidence(7)], allowed: ['booking:7', 'leave'] }),
    ],
  })]);
  expect(duplicateBooking(r, { q1: 'booking:7', q2: 'booking:7' })).toBe(true);
});

test('duplicateBooking: Vorgabe und Entscheidung auf derselben Buchung zählen zusammen', () => {
  const r = review([position('a', {
    quantities: [
      quantity('q1', { evidence: [evidence(7)], defaultAction: 'booking:7', allowed: ['booking:7', 'leave'] }),
      quantity('q2', { evidence: [evidence(7)], allowed: ['booking:7', 'leave'] }),
    ],
  })]);
  expect(duplicateBooking(r, { q2: 'booking:7' })).toBe(true);
});

test('duplicateBooking: verschiedene Buchungen oder Schätzungen sind nicht doppelt', () => {
  const r = review([position('a', {
    quantities: [
      quantity('q1', { evidence: [evidence(7), evidence(8)], allowed: ['booking:7', 'booking:8', 'estimate'] }),
      quantity('q2', { evidence: [evidence(7), evidence(8)], allowed: ['booking:7', 'booking:8', 'estimate'] }),
    ],
  })]);
  expect(duplicateBooking(r, { q1: 'booking:7', q2: 'booking:8' })).toBe(false);
  expect(duplicateBooking(r, { q1: 'estimate', q2: 'estimate' })).toBe(false);
});
