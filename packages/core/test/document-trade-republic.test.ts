import { describe, expect, test } from 'vitest';
import { tradeRepublic } from '../src/documents/parsers/tradeRepublic.ts';
import { textOf } from '../src/statements/parsers/text.ts';
import { readStatement } from '../src/statements/read.ts';
import { linesOf, mutate, pdf, readDocument, rejectionOf } from './statement-fixtures.ts';

// Erfundene Daten: Depot 1234567890, IBAN der Trade Republic (siehe synthetic/trade-republic-depot.ts).
const TR_IBAN = 'DE44100123450000013579';
const DEPOT = { broker: 'trade_republic', number: '1234567890' };
const ETF = { name: 'Beispiel ETF', isin: 'IE00BSPL0011', symbol: null };

// Gebaute Belege mit ihrem Buchungstext (Betrag in der BUCHUNG) und dem geänderten Betrag für den Summenfehler.
const DOCS = [
  { name: 'kauf-2025-06', booked: '-61,00 EUR', changed: '-61,01 EUR' },
  { name: 'verkauf-2025-09', booked: '32,74 EUR', changed: '32,75 EUR' },
  { name: 'sparplan-2025-06', booked: '-50,00 EUR', changed: '-50,01 EUR' },
  { name: 'saveback-2025-07', booked: '-15,00 EUR', changed: '-15,01 EUR' },
  { name: 'roundup-2025-07', booked: '-4,00 EUR', changed: '-4,01 EUR' },
  { name: 'dividende-2025-07', booked: '1.79 EUR', changed: '1.80 EUR' },
  // Altes Layout: Beträge mit Komma.
  { name: 'alt-kauf-2019-03', booked: '-101,00 EUR', changed: '-101,01 EUR' },
  { name: 'alt-verkauf-2019-11', booked: '59,00 EUR', changed: '59,01 EUR' },
  { name: 'alt-dividende-2019-06', booked: '1,35 EUR', changed: '1,36 EUR' },
];

describe('Trade Republic: Abrechnungen im neuen Layout', () => {
  test('kauf: Kauf mit Fremdkosten', async () => {
    expect(await readDocument('trade-republic', 'kauf-2025-06.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'aaaa-1111', iban: TR_IBAN, security: ETF, kind: 'buy', label: 'order',
      date: '2025-06-02', valueDate: '2025-06-04', quantity: 50_000_000, priceMicro: 120_000_000, amountCents: 61_00, feeCents: 1_00,
    });
  });

  test('verkauf: Verkauf mit Gebühr und Steuern', async () => {
    expect(await readDocument('trade-republic', 'verkauf-2025-09.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'aaaa-2222', iban: TR_IBAN, security: ETF, kind: 'sell', label: 'order',
      date: '2025-09-10', valueDate: '2025-09-12', quantity: 25_000_000, priceMicro: 140_000_000, amountCents: 32_74, feeCents: 1_00,
    });
  });

  test('sparplan: ohne Abrechnung, Stückzahl mit sechs Nachkommastellen', async () => {
    expect(await readDocument('trade-republic', 'sparplan-2025-06.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'aaaa-3333', iban: TR_IBAN, security: ETF, kind: 'buy', label: 'savings_plan',
      date: '2025-06-16', valueDate: '2025-06-18', quantity: 41_666_700, priceMicro: 120_000_000, amountCents: 50_00, feeCents: 0,
    });
  });

  test('saveback: Art und Kurs', async () => {
    expect(await readDocument('trade-republic', 'saveback-2025-07.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'aaaa-4444', iban: TR_IBAN, security: ETF, kind: 'buy', label: 'saveback',
      date: '2025-07-02', valueDate: '2025-07-04', quantity: 12_195_100, priceMicro: 123_000_000, amountCents: 15_00, feeCents: 0,
    });
  });

  test('roundup: kleine Stückzahl', async () => {
    expect(await readDocument('trade-republic', 'roundup-2025-07.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'aaaa-5555', iban: TR_IBAN, security: ETF, kind: 'buy', label: 'round_up',
      date: '2025-07-07', valueDate: '2025-07-09', quantity: 3_250_000, priceMicro: 123_000_000, amountCents: 4_00, feeCents: 0,
    });
  });

  test('dividende: Punkt als Dezimaltrennzeichen, Buchungstag, keine Referenz', async () => {
    expect(await readDocument('trade-republic', 'dividende-2025-07.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: null, iban: TR_IBAN,
      security: { name: 'Musterwerk Inc.', isin: 'US00MUST0015', symbol: null },
      kind: 'dividend', label: 'dividend',
      date: '2025-07-01', valueDate: '2025-07-01', quantity: 450_000_000, priceMicro: null, amountCents: 1_79, feeCents: 1,
    });
  });
});

describe('Trade Republic: altes Layout', () => {
  test('alt-kauf: Kauf mit Namenszusatz, Kurs in KURS, VALUTA', async () => {
    expect(await readDocument('trade-republic', 'alt-kauf-2019-03.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'bbbb-1111', iban: TR_IBAN,
      security: { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null }, kind: 'buy', label: 'order',
      date: '2019-03-12', valueDate: '2019-03-14', quantity: 200_000_000, priceMicro: 50_000_000, amountCents: 101_00, feeCents: 1_00,
    });
  });

  test('alt-verkauf: Verkauf mit Gebühr', async () => {
    expect(await readDocument('trade-republic', 'alt-verkauf-2019-11.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'bbbb-2222', iban: TR_IBAN,
      security: { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null }, kind: 'sell', label: 'order',
      date: '2019-11-05', valueDate: '2019-11-07', quantity: 100_000_000, priceMicro: 60_000_000, amountCents: 59_00, feeCents: 1_00,
    });
  });

  test('alt-dividende: Komma als Dezimaltrennzeichen, ISIN mit Präfix, keine Referenz', async () => {
    expect(await readDocument('trade-republic', 'alt-dividende-2019-06.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: null, iban: TR_IBAN,
      security: { name: 'Musterwerk Inc.', isin: 'US00MUST0015', symbol: null },
      kind: 'dividend', label: 'dividend',
      date: '2019-06-03', valueDate: '2019-06-03', quantity: 200_000_000, priceMicro: null, amountCents: 1_35, feeCents: 0,
    });
  });

  test('alt-uebertrag: eingehender Depotübertrag mit einer Position', async () => {
    expect(await readDocument('trade-republic', 'alt-uebertrag-2020-01.pdf')).toEqual({
      form: 'transfer', depot: DEPOT, ref: null, direction: 'in',
      positions: [{
        security: { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null },
        quantity: 200_000_000, date: '2020-01-15', valueDate: '2020-01-15',
      }],
    });
  });

  test('Depotübertrag: ohne ISIN der letzten Position ist der Beleg abgeschnitten', () => {
    const lines = linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json');
    const cut = lines.filter((l) => textOf(l.items) !== 'DE000MSTR014');
    expect(rejectionOf(() => tradeRepublic.parse(cut)).reason).toBe('truncated');
  });

  test('Depotübertrag: fehlt eine gedruckte Seite, ist der Beleg abgeschnitten', () => {
    const lines = linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json');
    mutate(lines, '1 von 1', '1 von 2', 'SEITE');
    expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('truncated');
  });

  for (const [find, replace] of [['2 Stk.', '2x Stk.'], ['2 Stk.', 'zwei'], ['1', 'A']] as const) {
    test(`Depotübertrag: Position mit "${replace}" statt "${find}" ist unlesbar`, () => {
      const lines = linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json');
      mutate(lines, find, replace, 'Muster AG');
      expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('unreadable_line');
    });
  }

  test('Depotübertrag: unlesbares Datum meldet die Zeile mit dem Datum', () => {
    const lines = linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json');
    mutate(lines, '15.01.2020', '15.13.2020', '15.01.2020');
    const at = lines.findIndex((l) => l.items.some((it) => it.str === '15.13.2020'));
    const rejection = rejectionOf(() => tradeRepublic.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length);
  });

  test('Depotübertrag ausgehend ist nicht unterstützt', () => {
    const lines = linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json');
    mutate(lines, 'DEPOTÜBERTRAG EINGEHEND', 'DEPOTÜBERTRAG AUSGEHEND', 'DEPOTÜBERTRAG');
    expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('unsupported');
  });

  test('erkennt den Depotübertrag und die Belege im alten Layout', () => {
    expect(tradeRepublic.detect(linesOf('trade-republic', 'alt-uebertrag-2020-01.items.json'))).toBe(true);
    expect(tradeRepublic.detect(linesOf('trade-republic', 'alt-kauf-2019-03.items.json'))).toBe(true);
  });
});

describe('Trade Republic: Gebühr und Steuer', () => {
  test('Steuerzeilen zählen nicht in feeCents, aber in die Summenprüfung', () => {
    const lines = linesOf('trade-republic', 'verkauf-2025-09.items.json');
    mutate(lines, '-1,20 EUR', '-1,21 EUR', 'Kapitalertragsteuer');
    expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Gebühr mit zufällig "Kurs" im Text zählt als Gebühr', () => {
    const lines = linesOf('trade-republic', 'kauf-2025-06.items.json');
    mutate(lines, 'Fremdkosten', 'Fremdkostenpauschale Kursstellung', 'Fremdkosten');
    expect(tradeRepublic.parse(lines)).toMatchObject({ feeCents: 1_00, amountCents: 61_00 });
  });

  test('Dividende: EUR-Zeile über der Zwischensumme wird nicht addiert', () => {
    const lines = linesOf('trade-republic', 'dividende-2025-07.items.json');
    const before = tradeRepublic.parse(lines);
    const at = lines.findIndex((l) => textOf(l.items).startsWith('Zwischensumme 1.145'));
    const extra = { page: 1, items: [{ str: 'Fremdkosten -0.05 EUR', x: 48, y: 500, fontSize: 9, width: 120 }], text: '', starts: [0] };
    lines.splice(at, 0, extra);
    expect(tradeRepublic.parse(lines)).toEqual(before);
  });

  test('Dividende: Seite 2 ändert den Betrag nicht', () => {
    const lines = linesOf('trade-republic', 'dividende-2025-07.items.json');
    const before = tradeRepublic.parse(lines);
    lines.push({ page: 2, items: [{ str: 'Steuerausgleich -9.99 EUR', x: 48, y: 100, fontSize: 9, width: 120 }], text: '', starts: [0] });
    expect(tradeRepublic.parse(lines)).toEqual(before);
  });
});

describe('Trade Republic: Buchung', () => {
  test('Zeile mit IBAN und unlesbarem Tag ist unlesbar', () => {
    const lines = linesOf('trade-republic', 'kauf-2025-06.items.json');
    mutate(lines, '2025-06-04', '2025-13-04', TR_IBAN);
    const at = lines.findIndex((l) => l.text.includes(TR_IBAN));
    const rejection = rejectionOf(() => tradeRepublic.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(at + 1);
  });

  test('ohne die Zeile unter dem Spaltenkopf ist der Beleg abgeschnitten', () => {
    const lines = linesOf('trade-republic', 'kauf-2025-06.items.json');
    const cut = lines.slice(0, lines.findIndex((l) => l.text.includes(TR_IBAN)));
    expect(rejectionOf(() => tradeRepublic.parse(cut)).reason).toBe('truncated');
  });
});

describe('Trade Republic: Ablehnung', () => {
  for (const { name } of DOCS) {
    test(`${name}: ohne BUCHUNG ist der Beleg abgeschnitten`, () => {
      const lines = linesOf('trade-republic', `${name}.items.json`);
      const cut = lines.slice(0, lines.findIndex((l) => textOf(l.items) === 'BUCHUNG'));
      expect(rejectionOf(() => tradeRepublic.parse(cut)).reason).toBe('truncated');
    });

    test(`${name}: geänderter Endbetrag ergibt document_mismatch`, () => {
      const { booked, changed } = DOCS.find((d) => d.name === name)!;
      const lines = linesOf('trade-republic', `${name}.items.json`);
      mutate(lines, booked, changed, TR_IBAN);
      expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('document_mismatch');
    });
  }
});

describe('Trade Republic: Erkennung und bestehende Kontoauszüge', () => {
  test('erkennt nur den neuen Beleg, nicht den Kontoauszug', () => {
    expect(tradeRepublic.detect(linesOf('trade-republic', 'kauf-2025-06.items.json'))).toBe(true);
    expect(tradeRepublic.detect(linesOf('trade-republic', 'kontoauszug-2025-03-ok.items.json'))).toBe(false);
  });

  // Die alten Fixtures bleiben bei ihrer Art; abgelehnte Varianten bleiben abgelehnt.
  const OLD: [string, string, string | null][] = [
    ['comdirect', 'finanzreport-2025-03-ok.pdf', 'statement'],
    ['comdirect', 'finanzreport-2025-03-balance-error.pdf', null],
    ['comdirect', 'finanzreport-2025-03-truncated.pdf', null],
    ['comdirect', 'finanzreport-2025-04-ok.pdf', 'statement'],
    ['comdirect', 'finanzreport-2025-05-ok.pdf', 'statement'],
    ['scalable', 'broker-2025-03-ok.pdf', 'statement'],
    ['scalable', 'broker-2025-03-balance-error.pdf', null],
    ['scalable', 'broker-2025-03-truncated.pdf', null],
    ['scalable', 'tagesgeld-2025-03-ok.pdf', 'statement'],
    ['scalable', 'tagesgeld-2025-03-balance-error.pdf', null],
    ['scalable', 'tagesgeld-2025-03-truncated.pdf', null],
    ['trade-republic', 'kontoauszug-2025-03-ok.pdf', 'statement'],
    ['trade-republic', 'kontoauszug-2025-03-balance-error.pdf', null],
    ['trade-republic', 'kontoauszug-2025-03-truncated.pdf', null],
    ['raisin', 'einlage-60-ok.pdf', 'confirmation'],
    ['raisin', 'einlage-60-truncated.pdf', null],
    ['raisin', 'einlage-60-term-mismatch.pdf', null],
    ['raisin', 'einlage-12-ok.pdf', 'confirmation'],
  ];

  for (const [dir, file, kind] of OLD) {
    test(`${dir}/${file} bleibt ${kind ?? 'abgelehnt'}`, async () => {
      const result = await readStatement(pdf(dir, file));
      expect(result.ok ? result.kind : 'abgelehnt').toBe(kind ?? 'abgelehnt');
    });
  }
});
