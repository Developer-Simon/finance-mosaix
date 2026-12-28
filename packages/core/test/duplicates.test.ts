import { describe, expect, test } from 'vitest';
import {
  choiceAllowed, duplicateBlock, duplicateFixed, duplicatePreset, duplicateSurvivor,
} from '../src/ledger/duplicates';
import type { DuplicateFacts } from '../src/ledger/duplicates';
import type { Transaction } from '../src/ledger/types';

/** Baut eine einfache Buchung mit einer Teilzeile über -5000. */
function facts(over: Partial<Omit<DuplicateFacts, 'tx'>> & { tx?: Partial<Transaction> } = {}): DuplicateFacts {
  const { tx: txOver = {}, ...rest } = over;
  const tx: Transaction = {
    id: 1, date: '2026-03-01', dateIsEstimated: false, accountId: 1, text: 'Miete', note: '',
    totalCents: null,
    lines: [{ id: 1, position: 0, categoryId: 7, amountCents: -5000, expression: null, linkedLineId: null }],
    excelNr: null,
    ...txOver,
  };
  return { tx, statement: false, correction: false, linked: false, deposits: [], partners: [], ...rest };
}

describe('duplicatePreset', () => {
  test('Excel gegen Auszug: Auszug gewinnt Datum, Konto und Betrag', () => {
    const pair = [
      facts({ tx: { id: 1, excelNr: 3 } }),
      facts({ tx: { id: 2 }, statement: true }),
    ] as const;
    expect(duplicatePreset(pair)).toEqual({ date: 1, account: 1, amount: 1, text: 0, category: 0 });
  });

  test('Auszug gegen Hand: Auszug gewinnt Datum, Konto und Betrag, Handtext und Hand-Kategorie', () => {
    const pair = [
      facts({ tx: { id: 1 }, statement: true }),
      facts({ tx: { id: 2 } }),
    ] as const;
    expect(duplicatePreset(pair)).toEqual({ date: 0, account: 0, amount: 0, text: 1, category: 1 });
  });

  test('Excel ohne Kategorie, Auszug mit Kategorie: Kategorie kommt vom Auszug', () => {
    const pair = [
      facts({ tx: { id: 1, excelNr: 3, lines: [{ id: 1, position: 0, categoryId: null, amountCents: -5000, expression: null, linkedLineId: null }] } }),
      facts({ tx: { id: 2 }, statement: true }),
    ] as const;
    const preset = duplicatePreset(pair);
    expect(preset.category).toBe(1);
    expect(preset.text).toBe(0);
  });

  test('Hand gegen Excel: alles auf Excel', () => {
    const pair = [
      facts({ tx: { id: 1 } }),
      facts({ tx: { id: 2, excelNr: 3 } }),
    ] as const;
    expect(duplicatePreset(pair)).toEqual({ date: 1, account: 1, amount: 1, text: 1, category: 1 });
  });

  test('zwei Auszüge, zwei von Hand: alles auf die angeklickte Seite 0', () => {
    const pair = [
      facts({ tx: { id: 1 }, statement: true }),
      facts({ tx: { id: 2 }, statement: true }),
    ] as const;
    const hand = [facts({ tx: { id: 3 } }), facts({ tx: { id: 4 } })] as const;
    expect(duplicatePreset(pair)).toEqual({ date: 0, account: 0, amount: 0, text: 0, category: 0 });
    expect(duplicatePreset(hand)).toEqual({ date: 0, account: 0, amount: 0, text: 0, category: 0 });
  });

  test('Excel aufgeteilt, gleiche Summe wie Auszug: Betrag und Kategorie von Excel, Datum vom Auszug', () => {
    const pair = [
      facts({
        tx: {
          id: 1, excelNr: 3, totalCents: -5000,
          lines: [
            { id: 1, position: 0, categoryId: 7, amountCents: -3000, expression: null, linkedLineId: null },
            { id: 2, position: 1, categoryId: 8, amountCents: -2000, expression: null, linkedLineId: null },
          ],
        },
      }),
      facts({ tx: { id: 2 }, statement: true }),
    ] as const;
    const preset = duplicatePreset(pair);
    expect(preset.amount).toBe(0);
    expect(preset.category).toBe(0);
    expect(preset.date).toBe(1);
  });

  test('Excel aufgeteilt, andere Summe: Betrag und Kategorie vom Auszug', () => {
    const pair = [
      facts({
        tx: {
          id: 1, excelNr: 3, totalCents: -5000,
          lines: [
            { id: 1, position: 0, categoryId: 7, amountCents: -3000, expression: null, linkedLineId: null },
            { id: 2, position: 1, categoryId: 8, amountCents: -2000, expression: null, linkedLineId: null },
          ],
        },
      }),
      facts({ tx: { id: 2, totalCents: null, lines: [{ id: 3, position: 0, categoryId: 7, amountCents: -4000, expression: null, linkedLineId: null }] }, statement: true }),
    ] as const;
    const preset = duplicatePreset(pair);
    expect(preset.amount).toBe(1);
    expect(preset.category).toBe(1);
  });

  test('Seite 0 mit Gegenbuchung: feste Seite 0, Betrag und Kategorie auf 0', () => {
    const pair = [
      facts({ tx: { id: 1 }, linked: true }),
      facts({ tx: { id: 2 } }),
    ] as const;
    expect(duplicateFixed(pair)).toEqual({ side: 0, reason: 'linked' });
    const preset = duplicatePreset(pair);
    expect(preset.amount).toBe(0);
    expect(preset.category).toBe(0);
  });
});

describe('duplicateFixed und duplicateSurvivor', () => {
  test('Seite 1 mit Festgeldanteil: feste Seite 1, Überlebender 1', () => {
    const pair = [
      facts({ tx: { id: 1 } }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: -2000 }] }),
    ] as const;
    expect(duplicateFixed(pair)).toEqual({ side: 1, reason: 'deposit' });
    expect(duplicateSurvivor(pair)).toBe(1);
  });

  test('ganze Festgeldverknüpfung auf Seite 1: keine feste Seite, Überlebender 1', () => {
    const pair = [
      facts({ tx: { id: 1 } }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: null }] }),
    ] as const;
    expect(duplicateFixed(pair)).toBeNull();
    expect(duplicateSurvivor(pair)).toBe(1);
  });

  test('ohne Verknüpfung: nur Seite 1 mit Excel-Nummer gewinnt', () => {
    const pair = [
      facts({ tx: { id: 1 } }),
      facts({ tx: { id: 2, excelNr: 3 } }),
    ] as const;
    expect(duplicateSurvivor(pair)).toBe(1);
  });

  test('ohne Verknüpfung und ohne Excel-Nummer: die kleinere id gewinnt', () => {
    const pair = [
      facts({ tx: { id: 4 } }),
      facts({ tx: { id: 2 } }),
    ] as const;
    expect(duplicateSurvivor(pair)).toBe(1);
  });
});

describe('duplicateBlock', () => {
  test('Korrektur auf einer Seite sperrt', () => {
    expect(duplicateBlock([facts({ tx: { id: 1 }, correction: true }), facts({ tx: { id: 2 } })] as const)).toBe('correction');
  });

  test('Übertragspaar sperrt, auf Seite 0 und umgekehrt', () => {
    expect(duplicateBlock([facts({ tx: { id: 1 }, partners: [2] }), facts({ tx: { id: 2 } })] as const)).toBe('transfer_pair');
    expect(duplicateBlock([facts({ tx: { id: 2 } }), facts({ tx: { id: 1 }, partners: [2] })] as const)).toBe('transfer_pair');
  });

  test('zwei verknüpfte Teilzeilen sperren', () => {
    expect(duplicateBlock([facts({ tx: { id: 1 }, linked: true }), facts({ tx: { id: 2 }, linked: true })] as const)).toBe('linked');
  });

  test('verknüpft gegen ganzes Festgeld sperrt, auf Seite 0 und umgekehrt', () => {
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, linked: true }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: null }] }),
    ] as const)).toBe('linked_deposit');
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, deposits: [{ depositId: 5, cents: null }] }),
      facts({ tx: { id: 2 }, linked: true }),
    ] as const)).toBe('linked_deposit');
  });

  test('ganzes Festgeld 5 gegen ganzes Festgeld 6 sperrt', () => {
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, deposits: [{ depositId: 5, cents: null }] }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 6, cents: null }] }),
    ] as const)).toBe('deposit');
  });

  test('ganzes Festgeld 5 gegen Anteil -2000 von Festgeld 5 sperrt', () => {
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, deposits: [{ depositId: 5, cents: null }] }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: -2000 }] }),
    ] as const)).toBe('deposit');
  });

  test('gleiches Festgeld ganz gegen ganz sperrt nicht, ebenso gleiche Anteile', () => {
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, deposits: [{ depositId: 5, cents: null }] }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: null }] }),
    ] as const)).toBeNull();
    expect(duplicateBlock([
      facts({ tx: { id: 1 }, deposits: [{ depositId: 5, cents: -2000 }] }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: -2000 }] }),
    ] as const)).toBeNull();
  });

  test('nichts davon ergibt keine Sperre', () => {
    expect(duplicateBlock([facts({ tx: { id: 1 } }), facts({ tx: { id: 2 } })] as const)).toBeNull();
  });
});

describe('choiceAllowed', () => {
  test('aufgeteilt mit abweichendem Betrag und Kategorie ist nicht erlaubt', () => {
    const pair = [
      facts({
        tx: {
          id: 1, totalCents: -5000,
          lines: [
            { id: 1, position: 0, categoryId: 7, amountCents: -3000, expression: null, linkedLineId: null },
            { id: 2, position: 1, categoryId: 8, amountCents: -2000, expression: null, linkedLineId: null },
          ],
        },
      }),
      facts({ tx: { id: 2 } }),
    ] as const;
    expect(choiceAllowed(pair, { date: 0, account: 0, amount: 0, text: 0, category: 1 })).toBe(false);
  });

  test('feste Seite, die nicht gewählt ist, ist nicht erlaubt', () => {
    const pair = [
      facts({ tx: { id: 1 } }),
      facts({ tx: { id: 2 }, deposits: [{ depositId: 5, cents: -2000 }] }),
    ] as const;
    expect(choiceAllowed(pair, { date: 0, account: 0, amount: 0, text: 0, category: 0 })).toBe(false);
  });

  test('der Vorschlag ist immer erlaubt', () => {
    const pair = [
      facts({ tx: { id: 1 }, statement: true }),
      facts({ tx: { id: 2 } }),
    ] as const;
    expect(choiceAllowed(pair, duplicatePreset(pair))).toBe(true);
  });
});
