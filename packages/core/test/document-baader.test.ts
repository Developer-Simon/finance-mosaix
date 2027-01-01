import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { baader } from '../src/documents/parsers/baader.ts';
import { DOCUMENT_PARSERS } from '../src/documents/parsers/index.ts';
import { textOf } from '../src/statements/parsers/text.ts';
import { linesOf, mutate, readDocument, rejectionOf } from './statement-fixtures.ts';

// Erfundene Daten: Depot 3456789012 (siehe synthetic/baader.ts). Gedruckt ist eine Kontonummer, keine IBAN.
const DEPOT = { broker: 'scalable', number: '3456789012' };
const ETF = { name: 'Beispiel ETF', isin: 'IE00BSPL0011', symbol: null };
const MUSTER = { name: 'Muster AG', isin: 'DE000MSTR014', symbol: null };
const ALT = { name: 'Alt Fonds', isin: 'LU00ALTE0018', symbol: null };
const NEU = { name: 'Neu Fonds', isin: 'LU00NEUE0019', symbol: null };

const FIXTURES = path.join(__dirname, 'fixtures', 'statements');

// Alle Item-Dateien eines Fixture-Ordners (für die Erkennung).
function itemFiles(dir: string): string[] {
  return fs.readdirSync(path.join(FIXTURES, dir)).filter((f) => f.endsWith('.items.json'));
}

describe('Baader: Abrechnungen', () => {
  test('kauf: Ausführung am Tag nach „zur Ausführung:“, Valuta und Kurs aus der STK-Zeile', async () => {
    expect(await readDocument('scalable', 'baader-kauf-2017-06.pdf')).toEqual({
      form: 'trade', depot: DEPOT, ref: '900001', iban: null, security: ETF, kind: 'buy', label: 'order',
      date: '2017-06-06', valueDate: '2017-06-08', quantity: 1_250_000_000, priceMicro: 18_200_000, amountCents: 227_50, feeCents: 0,
    });
  });

  test('storno: gleiche Abrechnung mit eigener Referenz', async () => {
    expect(await readDocument('scalable', 'baader-storno-2017-06.pdf')).toEqual({
      form: 'storno', ref: '900002',
      trade: {
        form: 'trade', depot: DEPOT, ref: '900002', iban: null, security: ETF, kind: 'buy', label: 'order',
        date: '2017-06-06', valueDate: '2017-06-08', quantity: 1_250_000_000, priceMicro: 18_200_000, amountCents: 227_50, feeCents: 0,
      },
    });
  });

  test('kauf: abgeschnittener Beleg ohne Belastung ist truncated', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    const cut = lines.filter((l) => !textOf(l.items).startsWith('Zu Lasten Konto'));
    expect(rejectionOf(() => baader.parse(cut)).reason).toBe('truncated');
  });

  test('kauf: geänderter Kurswert ergibt document_mismatch', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    mutate(lines, '227,50', '227,51', 'Kurswert');
    expect(rejectionOf(() => baader.parse(lines)).reason).toBe('document_mismatch');
  });

  test('kauf: Kurs ohne lesbaren Betrag ergibt unreadable_line mit der Zeile', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    mutate(lines, '18,20', '18,2x', 'STK 12,5');
    const at = lines.findIndex((l) => textOf(l.items).startsWith('STK'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(at + 1);
  });

  test('verkauf: anderer Text hinter „Wertpapierabrechnung:“ ist nicht unterstützt', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    mutate(lines, 'Wertpapierabrechnung: Kauf', 'Wertpapierabrechnung: Verkauf', 'Wertpapierabrechnung');
    expect(rejectionOf(() => baader.parse(lines)).reason).toBe('unsupported');
  });
});

describe('Baader: Fusion', () => {
  test('fusion: Ausbuchung und Einbuchung mit Steuern in der Summe', async () => {
    expect(await readDocument('scalable', 'baader-fusion-2020-11.pdf')).toEqual({
      form: 'exchange', depot: DEPOT, ref: '900003', date: '2020-11-20', valueDate: '2020-11-24',
      from: { security: ALT, quantity: 10_000_000_000 },
      to: { security: NEU, quantity: 10_000_000_000 },
      taxCents: 42_20,
    });
  });

  test('fusion: Steuern ohne Belastung sind abgeschnitten', () => {
    const lines = linesOf('scalable', 'baader-fusion-2020-11.items.json');
    const cut = lines.filter((l) => !textOf(l.items).startsWith('Zu Lasten Konto'));
    expect(rejectionOf(() => baader.parse(cut)).reason).toBe('truncated');
  });

  test('fusion: ohne Belastung und ohne Steuern ist taxCents 0 und die Valuta der Buchungstag', () => {
    const lines = linesOf('scalable', 'baader-fusion-2020-11.items.json');
    const plain = lines.filter((l) => {
      const text = textOf(l.items);
      return !text.startsWith('Zu Lasten Konto') && !/EUR \d[\d.]*,\d{2} -$/.test(text);
    });
    const doc = baader.parse(plain);
    expect(doc).toMatchObject({ form: 'exchange', taxCents: 0, date: '2020-11-20', valueDate: '2020-11-20' });
  });

  test('fusion: geänderte Steuerzeile ergibt document_mismatch', () => {
    const lines = linesOf('scalable', 'baader-fusion-2020-11.items.json');
    mutate(lines, '2,20 -', '2,21 -', 'Solidaritätszuschlag');
    expect(rejectionOf(() => baader.parse(lines)).reason).toBe('document_mismatch');
  });
});

describe('Baader: Depotausgang', () => {
  test('ausgang: zwei Wertpapierblöcke auf zwei Seiten mit Handelstag und Valuta', async () => {
    expect(await readDocument('scalable', 'baader-ausgang-2021-12.pdf')).toEqual({
      form: 'transfer', depot: DEPOT, ref: '900004', direction: 'out',
      positions: [
        { security: ETF, quantity: 14_012_500_000, date: '2021-12-03', valueDate: '2021-12-06' },
        { security: MUSTER, quantity: 2_500_000_000, date: '2021-12-03', valueDate: '2021-12-06' },
      ],
    });
  });

  test('ausgang: ohne zweite Seite ist der Beleg abgeschnitten', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    expect(rejectionOf(() => baader.parse(lines.filter((l) => l.page === 1))).reason).toBe('truncated');
  });

  test('ausgang: letzter Block ohne Valuta ist truncated', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    const last = lines.findLastIndex((l) => l.text.includes('Valuta:'));
    lines.splice(last, 1);
    expect(rejectionOf(() => baader.parse(lines)).reason).toBe('truncated');
  });
});

// Zeilennummer (1-based je Seite) der Zeile an Index at in lines.
function lineNo(lines: ReturnType<typeof linesOf>, at: number): number {
  return lines.slice(0, at + 1).filter((l) => l.page === lines[at]!.page).length;
}

describe('Baader: unvollständige Belege werden abgelehnt', () => {
  test('ausgang: verstümmelte Nominale-Zeile lässt den zweiten Block nicht still wegfallen', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    mutate(lines, 'Nominale', 'Nominal', 'DE000MSTR014');
    const at = lines.findIndex((l) => textOf(l.items).startsWith('STK 25'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(lines, at));
  });

  test('ausgang: fehlende Nominale-Zeile ergibt unreadable_line an der überzähligen STK-Zeile', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    lines.splice(lines.findIndex((l) => textOf(l.items).startsWith('Nominale ISIN: DE000MSTR014')), 1);
    const at = lines.findIndex((l) => textOf(l.items).startsWith('STK 25'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(lines, at));
  });

  test('ausgang: Handelstag mit Zeichen hinter dem Datum ist unreadable_line', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    mutate(lines, '03.12.2021', '03.12.2021x', 'Handelstag');
    const at = lines.findIndex((l) => l.text.includes('Handelstag:'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(lines, at));
  });

  test('ausgang: Valuta mit Zeichen hinter dem Datum ist unreadable_line', () => {
    const lines = linesOf('scalable', 'baader-ausgang-2021-12.items.json');
    mutate(lines, '06.12.2021', '06.12.2021 x', 'Valuta');
    const at = lines.findIndex((l) => l.text.includes('Valuta:'));
    expect(rejectionOf(() => baader.parse(lines)).reason).toBe('unreadable_line');
    expect(rejectionOf(() => baader.parse(lines)).line).toBe(lineNo(lines, at));
  });

  test('kauf: Depot-Nr. mit Leerzeichen im Wert ist unreadable_line statt abgeschnitten', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    mutate(lines, 'Depot-Nr.: 3456789012', 'Depot-Nr.: 3456 789012', 'Depot-Nr.');
    const at = lines.findIndex((l) => textOf(l.items).includes('Depot-Nr.:'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(lines, at));
  });

  test('kauf: Referenz-Nr. mit Leerzeichen im Wert ist unreadable_line', () => {
    const lines = linesOf('scalable', 'baader-kauf-2017-06.items.json');
    mutate(lines, 'Referenz-Nr.: 900001', 'Referenz-Nr.: 9000 01', 'Referenz-Nr.');
    const at = lines.findIndex((l) => textOf(l.items).includes('Referenz-Nr.:'));
    const rejection = rejectionOf(() => baader.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(lines, at));
  });

  test('fusion: nicht lesbare Steuerzeile ohne Belastung wird nicht als taxCents 0 gelesen', () => {
    const lines = linesOf('scalable', 'baader-fusion-2020-11.items.json');
    const plain = lines.filter((l) => !textOf(l.items).startsWith('Zu Lasten Konto'));
    mutate(plain, '40,00 -', '40,00 –', 'Kapitalertragsteuer');
    const at = plain.findIndex((l) => textOf(l.items).startsWith('Kapitalertragsteuer'));
    const rejection = rejectionOf(() => baader.parse(plain));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.line).toBe(lineNo(plain, at));
  });
});

describe('Baader: Erkennung', () => {
  test('erkennt die vier Belege und keine anderen Fixtures', () => {
    for (const dir of ['scalable', 'trade-republic']) {
      for (const file of itemFiles(dir)) {
        const lines = linesOf(dir, file);
        const isBaader = file.startsWith('baader-');
        expect(baader.detect(lines), `${dir}/${file}`).toBe(isBaader);
      }
    }
  });

  test('die Registry gibt die Belege an den Baader-Parser', () => {
    for (const file of ['baader-kauf-2017-06', 'baader-storno-2017-06', 'baader-fusion-2020-11', 'baader-ausgang-2021-12']) {
      const lines = linesOf('scalable', `${file}.items.json`);
      expect(DOCUMENT_PARSERS.find((p) => p.detect(lines))?.id, file).toBe('baader');
    }
  });
});
