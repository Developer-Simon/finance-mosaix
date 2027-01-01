import { describe, expect, test } from 'vitest';
import { scalable } from '../src/documents/parsers/scalable.ts';
import { textOf } from '../src/statements/parsers/text.ts';
import { readStatement } from '../src/statements/read.ts';
import { linesOf, mutate, pdf, readDocument, rejectionOf } from './statement-fixtures.ts';

// Erfundene Daten: Depot 2345678901, IBAN der Scalable Capital Bank (siehe synthetic/scalable-depot.ts).
const SC_IBAN = 'DE83120345670000086420';
const DEPOT = { broker: 'scalable', number: '2345678901' };
const ETF = { name: 'Beispiel ETF', isin: 'IE00BSPL0011', symbol: null };
const MUSTER = { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null };

// Gebaute Belege mit dem Betrag, wie er in der Schlusszeile steht, und dem geänderten Betrag für den Summenfehler.
const SETTLEMENTS = [
  { name: 'abrechnung-sparplan-2025-10', word: 'Belastung', booked: '100,00 EUR', changed: '100,01 EUR' },
  { name: 'abrechnung-verkauf-2025-11', word: 'Gutschrift', booked: '487,00 EUR', changed: '487,01 EUR' },
];

describe('Scalable: Abrechnungen', () => {
  test('sparplan: Kauf mit Art Sparplan, Stückzahl mit Dezimalstellen', async () => {
    expect(await readDocument('scalable', 'abrechnung-sparplan-2025-10.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'SC1111', iban: SC_IBAN, security: ETF, kind: 'buy', label: 'savings_plan',
      date: '2025-10-06', valueDate: '2025-10-08', quantity: 50_000_000, priceMicro: 200_000_000, amountCents: 100_00, feeCents: 0,
    });
  });

  test('verkauf: Verkauf mit Gebühr, Steuern nur in der Summe', async () => {
    expect(await readDocument('scalable', 'abrechnung-verkauf-2025-11.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: 'SC2222', iban: SC_IBAN, security: MUSTER, kind: 'sell', label: 'order',
      date: '2025-11-14', valueDate: '2025-11-18', quantity: 1_000_000_000, priceMicro: 50_000_000, amountCents: 487_00, feeCents: 99,
    });
  });

  for (const { name } of SETTLEMENTS) {
    test(`${name}: ohne Schlusszeile ist der Beleg abgeschnitten`, () => {
      const lines = linesOf('scalable', `${name}.items.json`);
      const cut = lines.filter((l) => !/^(Belastung|Gutschrift|Der Betrag)/.test(textOf(l.items)));
      expect(rejectionOf(() => scalable.parse(cut)).reason).toBe('truncated');
    });

    test(`${name}: geänderter Endbetrag ergibt document_mismatch`, () => {
      const { booked, changed, word } = SETTLEMENTS.find((s) => s.name === name)!;
      const lines = linesOf('scalable', `${name}.items.json`);
      mutate(lines, booked, changed, word);
      expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('document_mismatch');
    });
  }

  test('sparplan: geänderter Kurs passt nicht zu Stück × Kurs', () => {
    const lines = linesOf('scalable', 'abrechnung-sparplan-2025-10.items.json');
    mutate(lines, '200,00 EUR', '250,00 EUR', 'Beispiel ETF');
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('document_mismatch');
  });

  test('sparplan: Gebühr beim Kauf erhöht die Belastung', () => {
    const lines = linesOf('scalable', 'abrechnung-sparplan-2025-10.items.json');
    const at = lines.findIndex((l) => textOf(l.items).startsWith('Belastung'));
    const fee = { ...lines[at]!, items: [{ str: 'Ordergebühr', x: 420, y: 400, fontSize: 8, width: 45 }, { str: '-0,99 EUR', x: 485, y: 400, fontSize: 8, width: 38 }] };
    mutate(lines, '100,00 EUR', '100,99 EUR', 'Belastung');
    lines.splice(at, 0, fee);
    expect(scalable.parse(lines)).toMatchObject({ amountCents: 100_99, feeCents: 99 });
  });

  test('verkauf: Seite 2 mit Steuerdetails ändert das Ergebnis nicht', () => {
    const lines = linesOf('scalable', 'abrechnung-verkauf-2025-11.items.json');
    const before = scalable.parse(lines);
    lines.push({ page: 2, items: [{ str: 'Steuern -99,99 EUR', x: 523, y: 100, fontSize: 9, width: 90 }], text: '', starts: [0] });
    expect(scalable.parse(lines)).toEqual(before);
  });
});

describe('Scalable: Dividende', () => {
  test('dividende: Buchungstag, Nettobetrag, Steuern in der Summe, keine Depotnummer', async () => {
    expect(await readDocument('scalable', 'dividende-2025-09.pdf')).toEqual({
      form: 'trade', depot: { broker: 'scalable', number: null }, ref: null, iban: SC_IBAN,
      security: MUSTER, kind: 'dividend', label: 'dividend',
      date: '2025-09-24', valueDate: '2025-09-25', quantity: 10_000_000_000, priceMicro: null, amountCents: 36_81, feeCents: 0,
    });
  });

  test('dividende: abgeschnittener Beleg ohne Nettobetrag', () => {
    const lines = linesOf('scalable', 'dividende-2025-09.items.json');
    const cut = lines.filter((l) => !textOf(l.items).startsWith('Nettobetrag'));
    expect(rejectionOf(() => scalable.parse(cut)).reason).toBe('truncated');
  });

  test('dividende: keine lesbare IBAN ergibt unreadable_line mit der Zeile', () => {
    const lines = linesOf('scalable', 'dividende-2025-09.items.json');
    mutate(lines, 'DE83120345670000086420 (BEISPIELBIC)', 'DE83120345670000086421 (BEISPIELBIC)', 'Verrechnungskonto');
    const at = lines.findIndex((l) => textOf(l.items).startsWith('Verrechnungskonto'));
    const rejection = rejectionOf(() => scalable.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length);
  });

  test('dividende: Beschriftung des Nettobetrags ist beliebig, spätere Beträge zählen nicht', () => {
    const lines = linesOf('scalable', 'dividende-2025-09.items.json');
    mutate(lines, 'Nettobetrag', 'Auszahlung', '36,81');
    expect(scalable.parse(lines)).toMatchObject({ amountCents: 36_81, feeCents: 0 });
  });

  test('dividende: geänderter Nettobetrag ergibt document_mismatch', () => {
    const lines = linesOf('scalable', 'dividende-2025-09.items.json');
    mutate(lines, '36,81 EUR', '36,82 EUR', 'Nettobetrag');
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('document_mismatch');
  });
});

describe('Scalable: Depoteingang und Ausgang', () => {
  test('eingang: zwei Positionen mit Stück, Buchung und Wertstellung', async () => {
    expect(await readDocument('scalable', 'eingang-2021-12.pdf')).toEqual({
      form: 'transfer', depot: DEPOT, ref: null, direction: 'in',
      positions: [
        { security: ETF, quantity: 14_012_500_000, date: '2021-12-06', valueDate: '2021-12-09' },
        { security: MUSTER, quantity: 2_500_000_000, date: '2021-12-06', valueDate: '2021-12-09' },
      ],
    });
  });

  test('eingang: ohne Positionen ist der Beleg abgeschnitten', () => {
    const lines = linesOf('scalable', 'eingang-2021-12.items.json');
    const head = lines.findIndex((l) => textOf(l.items).includes('Stückzahl'));
    expect(rejectionOf(() => scalable.parse(lines.slice(0, head + 1))).reason).toBe('truncated');
  });

  test('eingang: fehlt eine gedruckte Seite, ist der Beleg abgeschnitten', () => {
    const lines = linesOf('scalable', 'eingang-2021-12.items.json');
    mutate(lines, '1 / 1', '1 / 2', 'Seite');
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('truncated');
  });

  for (const printed of ['140,125', 'ca. 140']) {
    test(`eingang: Stückzahl "${printed}" ergibt unreadable_line mit der Zeile`, () => {
      const lines = linesOf('scalable', 'eingang-2021-12.items.json');
      mutate(lines, '140.125', printed, 'Beispiel ETF');
      const at = lines.findIndex((l) => textOf(l.items).includes(printed));
      const rejection = rejectionOf(() => scalable.parse(lines));
      expect(rejection.reason).toBe('unreadable_line');
      expect(rejection.line).toBe(lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length);
    });
  }

  test('Depotausgang (Depot ohne „in“) ist nicht unterstützt', () => {
    const lines = linesOf('scalable', 'eingang-2021-12.items.json');
    mutate(lines, 'in Depot 2345678901', 'Ausgang Depot 2345678901', 'in Depot');
    expect(scalable.detect(lines)).toBe(true);
    expect(rejectionOf(() => scalable.parse(lines)).reason).toBe('unsupported');
  });
});

describe('Scalable: Erkennung und bestehende Kontoauszüge', () => {
  test('erkennt die Belege, nicht die Kontoauszüge', () => {
    expect(scalable.detect(linesOf('scalable', 'abrechnung-sparplan-2025-10.items.json'))).toBe(true);
    expect(scalable.detect(linesOf('scalable', 'dividende-2025-09.items.json'))).toBe(true);
    expect(scalable.detect(linesOf('scalable', 'broker-2025-03-ok.items.json'))).toBe(false);
  });

  test('Kontoauszug mit einer Zeile „Ihr Depot 2345678901“ ist kein Beleg', () => {
    const lines = linesOf('scalable', 'broker-2025-03-ok.items.json');
    lines.push({ page: 1, items: [{ str: 'Ihr Depot 2345678901', x: 70, y: 600, fontSize: 8, width: 100 }], text: '', starts: [0] });
    expect(scalable.detect(lines)).toBe(false);
  });

  for (const file of ['broker-2025-03-ok.pdf', 'tagesgeld-2025-03-ok.pdf']) {
    test(`${file} bleibt ein Kontoauszug`, async () => {
      const result = await readStatement(pdf('scalable', file));
      expect(result.ok && result.kind).toBe('statement');
    });
  }
});
