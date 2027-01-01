import { describe, expect, test } from 'vitest';
import { scalable } from '../src/documents/parsers/scalable.ts';
import { tradeRepublic } from '../src/documents/parsers/tradeRepublic.ts';
import { tradeRepublicLists } from '../src/documents/parsers/tradeRepublicLists.ts';
import { textOf } from '../src/statements/parsers/text.ts';
import { linesOf, mutate, readDocument, rejectionOf } from './statement-fixtures.ts';

// Zeilennummer (1-based je Seite) der Zeile at in lines, wie sie der Ablehnungsgrund nennt.
function lineOn(lines: ReturnType<typeof linesOf>, at: number): number {
  return lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length;
}

// Zusätzliche Zeile mit Items (Text, x), etwa eine Position nach dem Schluss.
function lineWith(page: number, cells: [string, number][]): ReturnType<typeof linesOf>[number] {
  return { page, text: '', starts: [0], items: cells.map(([str, x]) => ({ str, x, y: 300, fontSize: 9, width: str.length * 5 })) };
}

// Erfundene Daten: Depot 1234567890 (Trade Republic) und 2345678901 (Scalable).
const TR_DEPOT = { broker: 'trade_republic', number: '1234567890' };
const SC_DEPOT = { broker: 'scalable', number: '2345678901' };
const ETF = { name: 'Beispiel ETF', isin: 'IE00BSPL0011', symbol: null };
const MUSTER = { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null };

describe('Trade Republic: Depotauszug und Vermögensübersicht', () => {
  test('depotauszug: je Position Stück, Kurs, Kaufwert und Kurswert; Name nur die erste Zeile', async () => {
    expect(await readDocument('trade-republic', 'depotauszug-2020-03.pdf')).toEqual({
      form: 'holdings', depot: TR_DEPOT, date: '2020-03-31', scope: 'isin', omitted: [],
      positions: [
        { security: ETF, quantity: 31_000_700, digits: 6, priceMicro: 100_000_000, priceDate: '2020-03-28', valueCents: 31_00, costCents: 28_00 },
        { security: MUSTER, quantity: 100_000_000, digits: 0, priceMicro: 45_000_000, priceDate: '2020-03-28', valueCents: 45_00, costCents: 50_50 },
      ],
    });
  });

  test('vermögensübersicht: alle Seiten, Krypto mit Kürzel, Cash nur als Bereich', async () => {
    expect(await readDocument('trade-republic', 'vermoegen-2025-12.pdf')).toEqual({
      form: 'holdings', depot: TR_DEPOT, date: '2025-12-31', scope: 'all', omitted: ['Cash'],
      positions: [
        { security: ETF, quantity: 150_000_000, digits: 1, priceMicro: 130_000_000, priceDate: '2025-12-30', valueCents: 195_00, costCents: null },
        { security: MUSTER, quantity: 200_000_000, digits: 0, priceMicro: 50_000_000, priceDate: '2025-12-30', valueCents: 100_00, costCents: null },
        { security: { name: 'Beispiel Beteiligung', isin: 'LU00BETG0012', symbol: null }, quantity: 1_000_000_000, digits: 0, priceMicro: 10_500_000, priceDate: '2025-12-05', valueCents: 105_00, costCents: null },
        { security: { name: 'Bitcoin', isin: null, symbol: 'BTC' }, quantity: 1_000_000, digits: 2, priceMicro: 80_000_000_000, priceDate: '2025-12-31', valueCents: 800_00, costCents: null },
      ],
    });
  });

  test('depotauszug: abgeschnitten ohne ANZAHL POSITIONEN ergibt truncated', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    const cut = lines.slice(0, lines.findIndex((l) => textOf(l.items).startsWith('ANZAHL POSITIONEN')));
    expect(rejectionOf(() => tradeRepublicLists.parse(cut)).reason).toBe('truncated');
  });

  test('vermögensübersicht: fehlt der Schluss des letzten Bereichs, ist der Beleg abgeschnitten', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json');
    const cut = lines.slice(0, lines.findLastIndex((l) => textOf(l.items).startsWith('ANZAHL POSITIONEN')));
    expect(rejectionOf(() => tradeRepublicLists.parse(cut)).reason).toBe('truncated');
  });

  // Bei "1 Stk." ist die Toleranz nach Brief halbe Stückstelle × Kurs (30 EUR), deshalb hier der ETF mit 0.310007 Stk.
  test('depotauszug: geänderter Kurs ergibt document_mismatch (Stück × Kurs)', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    mutate(lines, '100,00', '101,00', 'Beispiel ETF');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('depotauszug: geänderte Summe ergibt document_mismatch', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    mutate(lines, 'SUMME KURSWERTE: 76,00 EUR', 'SUMME KURSWERTE: 76,01 EUR', 'ANZAHL POSITIONEN');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('depotauszug: unlesbare Stückzahl wird mit Zeile gemeldet', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    mutate(lines, '0.310007 Stk.', '0.31x007 Stk.', 'Beispiel ETF');
    const at = lines.findIndex((l) => l.items.some((it) => it.str === '0.31x007 Stk.'));
    const rejection = rejectionOf(() => tradeRepublicLists.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length);
  });

  test('depotauszug: Betrag ohne lesbare Stückzahl ist unlesbar, auch ohne Summenprüfung', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    mutate(lines, '0.310007 Stk.', 'Stk.', 'Beispiel ETF');
    const at = lines.findIndex((l) => l.items.some((it) => it.str === 'Stk.'));
    const rejection = rejectionOf(() => tradeRepublicLists.parse(lines, { sums: false }));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineOn(lines, at));
  });

  test('depotauszug: Position nach dem Schluss ist unlesbar', () => {
    const lines = linesOf('trade-republic', 'depotauszug-2020-03.items.json');
    const end = lines.findIndex((l) => textOf(l.items).startsWith('ANZAHL POSITIONEN'));
    lines.splice(end + 1, 0, lineWith(2, [['1 Stk.', 74], ['10,00', 500]]));
    const rejection = rejectionOf(() => tradeRepublicLists.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineOn(lines, end + 1));
  });

  test('vermögensübersicht: GESAMT weicht ab, ergibt document_mismatch', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json');
    mutate(lines, '1.300,00 EUR', '1.301,00 EUR', 'GESAMT');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('vermögensübersicht: Cash weicht ab, ergibt document_mismatch', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json');
    mutate(lines, '100,00 EUR', '100,01 EUR', 'Cashkonto');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('vermögensübersicht: unlesbarer Wert einer Position ist unlesbar', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json');
    mutate(lines, '195,00', '19x,00', 'Beispiel ETF');
    const at = lines.findIndex((l) => l.items.some((it) => it.str === '19x,00'));
    const rejection = rejectionOf(() => tradeRepublicLists.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineOn(lines, at));
  });

  test('vermögensübersicht: Bereich CASH ohne Betrag ist abgeschnitten', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json').filter((l) => !textOf(l.items).startsWith('Cashkonto'));
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('truncated');
  });

  for (const file of ['depotauszug-2020-03', 'vermoegen-2025-12']) {
    test(`${file}: fehlt eine gedruckte Seite, ist der Beleg abgeschnitten`, () => {
      const lines = linesOf('trade-republic', `${file}.items.json`);
      const last = Math.max(...lines.map((l) => l.page));
      expect(rejectionOf(() => tradeRepublicLists.parse(lines.filter((l) => l.page < last))).reason).toBe('truncated');
    });
  }

  test('vermögensübersicht: der alte Trade-Republic-Parser nimmt den Beleg nicht an', () => {
    expect(tradeRepublic.detect(linesOf('trade-republic', 'vermoegen-2025-12.items.json'))).toBe(false);
  });

  test('vermögensübersicht: Summe auf Seite 2 wird geprüft (alle Seiten werden gelesen)', () => {
    const lines = linesOf('trade-republic', 'vermoegen-2025-12.items.json');
    mutate(lines, '800,00 EUR', '800,01 EUR', 'ANZAHL POSITIONEN');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('erkennt nur die Listen, nicht die Abrechnung oder den Kontoauszug', () => {
    expect(tradeRepublicLists.detect(linesOf('trade-republic', 'depotauszug-2020-03.items.json'))).toBe(true);
    expect(tradeRepublicLists.detect(linesOf('trade-republic', 'vermoegen-2025-12.items.json'))).toBe(true);
    expect(tradeRepublicLists.detect(linesOf('trade-republic', 'kauf-2025-06.items.json'))).toBe(false);
    expect(tradeRepublicLists.detect(linesOf('trade-republic', 'kontoauszug-2025-03-ok.items.json'))).toBe(false);
    expect(tradeRepublic.detect(linesOf('trade-republic', 'depotauszug-2020-03.items.json'))).toBe(false);
  });
});

describe('Scalable: Depotauszug', () => {
  test('gruppen mit Stück (Dezimalpunkt), Wert und abgeleitetem Kurs', async () => {
    expect(await readDocument('scalable', 'depotauszug-2025-06.pdf')).toEqual({
      form: 'holdings', depot: SC_DEPOT, date: '2025-06-30', scope: 'isin', omitted: [],
      positions: [
        { security: ETF, quantity: 1_250_000_000, digits: 4, priceMicro: 120_000_000, priceDate: '2025-06-30', valueCents: 1_500_00, costCents: null },
        { security: MUSTER, quantity: 10_000_000_000, digits: 1, priceMicro: 50_000_000, priceDate: '2025-06-30', valueCents: 5_000_00, costCents: null },
      ],
    });
  });

  test('letzte Gruppe ohne Gesamt ergibt truncated', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    const cut = lines.slice(0, lines.findLastIndex((l) => textOf(l.items).startsWith('Gesamt')));
    expect(rejectionOf(() => scalable.parse(cut)).reason).toBe('truncated');
  });

  test('ohne zweite Seite ergibt truncated', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    expect(rejectionOf(() => scalable.parse(lines.filter((l) => l.page === 1))).reason).toBe('truncated');
  });

  test('Gesamt der Übersicht weicht ab, ergibt document_mismatch', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    mutate(lines, '6.500,00 EUR', '6.501,00 EUR', 'Gesamt');
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('document_mismatch');
  });

  test('geänderter Gruppenwert ergibt document_mismatch', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    mutate(lines, '1.500,00 EUR', '1.501,00 EUR', 'Beispiel ETF');
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Position ohne lesbare Stückzahl ist unlesbar, auch ohne Summenprüfung', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    mutate(lines, '12.5000', 'Stk.', 'Beispiel ETF');
    const at = lines.findIndex((l) => l.items.some((it) => it.str === 'Stk.'));
    const rejection = rejectionOf(() => scalable.parse(lines, { sums: false }));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineOn(lines, at));
  });

  test('Position nach der letzten Gruppe ist unlesbar', () => {
    const lines = linesOf('scalable', 'depotauszug-2025-06.items.json');
    const end = lines.findLastIndex((l) => textOf(l.items).startsWith('Gesamt'));
    lines.splice(end + 1, 0, lineWith(2, [['2', 72], ['100,00 EUR', 480]]));
    const rejection = rejectionOf(() => scalable.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineOn(lines, end + 1));
  });

  test('erkennt den Depotauszug und nicht die Abrechnung', () => {
    expect(scalable.detect(linesOf('scalable', 'depotauszug-2025-06.items.json'))).toBe(true);
    expect(scalable.detect(linesOf('scalable', 'abrechnung-sparplan-2025-10.items.json'))).toBe(true);
    expect(tradeRepublicLists.detect(linesOf('scalable', 'depotauszug-2025-06.items.json'))).toBe(false);
  });
});
