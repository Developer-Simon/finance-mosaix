import type { SplitBooking, SplitPreview } from '@mosaix/core';
import { describe, expect, test } from 'vitest';
import { type DepositForm, emptyForm } from '../../src/renderer/src/deposits/formModel';
import { canSplit, partsOf, shareError, type SplitRow } from '../../src/renderer/src/deposits/splitModel';

const TODAY = '2026-12-27';

/** Vollständige Zeile: 10.000 € zu 2,75 % ab 01.06.2025 für 24 Monate. */
function full(name: string): DepositForm {
  return { ...emptyForm(TODAY), name, amount: '10.000,00', rate: '2,75', start: '2025-06-01', months: '24' };
}

function rows(...forms: DepositForm[]): SplitRow[] {
  return forms.map((form, i) => ({ id: i + 1, form }));
}

function preview(over: Partial<SplitPreview> = {}): SplitPreview {
  return { standCents: 3000000, partsCents: 2500000, restCents: 500000, deviations: [], bookings: [], ...over };
}

function booking(over: Partial<SplitBooking> = {}): SplitBooking {
  return { transactionId: 11, role: 'open', date: '2025-06-01', text: 'Anlage Raisin', cents: -1000000, shares: [-1000000, 0], ...over };
}

describe('partsOf', () => {
  test('eine unvollständige Zeile ergibt null', () => {
    expect(partsOf(rows(full('Bank A'), emptyForm(TODAY)))).toBeNull();
  });

  test('vollständige Zeilen ergeben die Teile mit Vertragsdaten', () => {
    const parts = partsOf(rows(full('Bank A'), full('Bank B')));
    expect(parts).toHaveLength(2);
    expect(parts?.[0]).toMatchObject({
      name: 'Bank A',
      terms: { principalCents: 1000000, rateMilli: 2750, start: '2025-06-01', months: 24, mode: 'end' },
    });
  });

  test('ein Sparplan ist ein Teil mit seiner Rate', () => {
    const parts = partsOf(rows(full('Bank A'), { ...full('Plan'), kind: 'plan', saving: '100', every: '3' }));
    expect(parts?.[1]).toMatchObject({ name: 'Plan', terms: { principalCents: 1000000, mode: 'compound', saving: { cents: 10000, everyMonths: 3 } } });
  });
});

describe('canSplit', () => {
  const parts = partsOf(rows(full('Bank A'), full('Bank B')));

  test('ohne Vorschau oder ohne Teile nicht', () => {
    expect(canSplit(null, parts, true)).toBe(false);
    expect(canSplit(preview(), null, true)).toBe(false);
  });

  test('bei nur einem Ergebnis nicht', () => {
    const one = partsOf(rows(full('Bank A')));
    expect(canSplit(preview({ restCents: 0 }), one, false)).toBe(false);
  });

  test('bei verbleibendem Rest ohne Häkchen nicht', () => {
    expect(canSplit(preview({ restCents: 500000 }), parts, false)).toBe(false);
  });

  test('mit Häkchen beim Rest ja, und zwei Teile ohne Rest ja', () => {
    expect(canSplit(preview({ restCents: 500000 }), parts, true)).toBe(true);
    expect(canSplit(preview({ restCents: 0 }), parts, false)).toBe(true);
  });

  test('bei einem Buchungsanteil, der nicht passt, nicht', () => {
    expect(canSplit(preview({ restCents: 0, bookings: [booking({ shares: [-2000000, 0] })] }), parts, false)).toBe(false);
  });
});

describe('shareError', () => {
  test('ein Anteil größer als die Buchung ist ein Fehler', () => {
    expect(shareError(booking({ shares: [-1500000, 0] }))).toBe(true);
  });

  test('ein falsches Vorzeichen ist ein Fehler', () => {
    expect(shareError(booking({ shares: [500000, 0] }))).toBe(true);
  });

  test('ein Bruchteil in Cent ist ein Fehler', () => {
    expect(shareError(booking({ shares: [-10.5, 0] }))).toBe(true);
  });

  test('Anteile innerhalb der Buchung sind gültig, auch null', () => {
    expect(shareError(booking({ shares: [-400000, -600000] }))).toBe(false);
    expect(shareError(booking({ shares: [0, -1000000] }))).toBe(false);
  });
});
