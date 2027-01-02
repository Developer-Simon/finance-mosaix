import { describe, expect, test } from 'vitest';
import type { Line } from '../../anonymize/src/types.ts';
import { tradeRepublicLists } from '../src/documents/parsers/tradeRepublicLists.ts';
import { linesOf, mutate, readDocument, rejectionOf } from './statement-fixtures.ts';

// Erfundene Daten: IBAN der Trade Republic (siehe synthetic/trade-republic-depot.ts).
const TR_IBAN = 'DE44100123450000013579';

// Fügt vor der Zeile mit dem Text `before` eine Zeile ein, die wie die Zeile `like` aufgebaut ist und den Text `label` trägt.
function insertBefore(lines: Line[], before: string, like: string, label: string): Line[] {
  // Der Text der Zeilen trennt Spalten mit Tabulatoren; verglichen wird mit einfachen Leerzeichen.
  const plain = (l: Line) => l.text.replace(/\s+/g, ' ');
  const at = lines.findIndex((l) => plain(l) === before);
  const template = lines.find((l) => plain(l) === like);
  if (at === -1 || template === undefined) throw new Error('Testzeile fehlt');
  const row: Line = { ...template, text: label, items: [{ ...template.items[0]!, str: label }] };
  return [...lines.slice(0, at), row, ...lines.slice(at)];
}

describe('Trade Republic: Zinsabrechnung', () => {
  test('zinsen: Zeiträume, Nettobetrag und Buchung', async () => {
    expect(await readDocument('trade-republic', 'zinsen-2025-06.pdf')).toEqual({
      form: 'interest',
      broker: 'trade_republic',
      iban: TR_IBAN,
      date: '2025-06-30',
      periods: [
        { from: '2025-06-01', to: '2025-06-16', rateMilli: 2250 },
        { from: '2025-06-17', to: '2025-06-30', rateMilli: 2000 },
      ],
      netCents: 12_98,
      bookedOn: '2025-07-01',
    });
  });

  test('abgeschnitten: ohne Buchung ist der Beleg unvollständig', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    const cut = lines.slice(0, lines.findIndex((l) => l.text === 'BUCHUNG'));
    expect(rejectionOf(() => tradeRepublicLists.parse(cut)).reason).toBe('truncated');
  });

  test('Summe: Steuern und Gesamt des Abschnitts Zinsen stimmen nicht', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '12,98 EUR', '12,99 EUR', 'Gesamt');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Summe: die Gesamtbeträge stimmen nicht mit der Buchung überein', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '12,98 EUR', '12,99 EUR', '01.07.2025');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Lücke: der zweite Zeitraum beginnt nicht am Tag nach dem ersten', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '17.06.2025 - 30.06.2025', '18.06.2025 - 30.06.2025', '2,00%');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('unlesbarer Betrag wird mit Zeile abgelehnt', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '-0,24 EUR', '-0,2x EUR', 'Solidaritätszuschlag');
    const rejection = rejectionOf(() => tradeRepublicLists.parse(lines));
    expect(rejection.reason).toBe('unreadable_line');
    expect(rejection.page).toBe(1);
    expect(rejection.line).not.toBeNull();
  });

  test('unlesbarer Zeitraum wird abgelehnt', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '01.06.2025 - 16.06.2025', '01.06.2025 - 16.13.2025', '2,25%');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('unreadable_line');
  });

  test('Stichtag passt nicht zum Ende des letzten Zeitraums', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, 'zum 30.06.2025', 'zum 01.07.2025', 'zum 30.06.2025');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Bruttozins plus Steuern ergibt nicht das Gesamt des Abschnitts', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '-4,41 EUR', '-4,42 EUR', 'Kapitalertragsteuer');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Bemessungsgrundlage weicht vom Ertrag der Tabelle ab', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '17,63 EUR', '18,63 EUR', 'Cash');
    mutate(lines, '17,63 EUR', '18,63 EUR', 'Gesamt');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Zeile mit Bezeichnung ohne Satz oder Betrag in der Zinstabelle wird nicht übergangen', () => {
    const lines = insertBefore(linesOf('trade-republic', 'zinsen-2025-06.items.json'), 'Cash Zinsen 17,63 EUR', 'Cash Zinsen 17,63 EUR', 'Zinssatz');
    for (const sums of [true, false]) {
      const rejection = rejectionOf(() => tradeRepublicLists.parse(lines, { sums }));
      expect(rejection.reason, `sums ${sums}`).toBe('unreadable_line');
      expect(rejection.line, `sums ${sums}`).not.toBeNull();
    }
  });

  test('Zeile mit Bezeichnung ohne Betrag in einem offenen Abschnitt wird nicht übergangen', () => {
    const lines = insertBefore(linesOf('trade-republic', 'zinsen-2025-06.items.json'), 'Kapitalertragsteuer -4,41 EUR', 'Kapitalertragsteuer -4,41 EUR', 'Steuer unbekannt');
    for (const sums of [true, false]) {
      expect(rejectionOf(() => tradeRepublicLists.parse(lines, { sums })).reason, `sums ${sums}`).toBe('unreadable_line');
    }
  });

  test('zweiter Abschnitt derselben Art überschreibt den ersten nicht', () => {
    const lines = insertBefore(linesOf('trade-republic', 'zinsen-2025-06.items.json'), 'ABRECHNUNG - DIVIDENDE', 'ABRECHNUNG - ZINSEN', 'ABRECHNUNG - ZINSEN');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('unreadable_line');
  });

  test('ohne Satzwechsel: Satz in der Ertragszeile, ohne Dividende', async () => {
    expect(await readDocument('trade-republic', 'zinsen-2024-04.pdf')).toEqual({
      form: 'interest',
      broker: 'trade_republic',
      iban: TR_IBAN,
      date: '2024-04-30',
      periods: [{ from: '2024-04-01', to: '2024-04-30', rateMilli: 4000 }],
      netCents: 22_09,
      bookedOn: '2024-05-01',
    });
  });

  // Passt die Buchung nicht mehr auf Seite 1, folgen Fußzeilen, Seitenkopf und dann die Buchung auf Seite 2.
  const bookingOnSecondPage = () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    const at = lines.findIndex((l) => l.text === 'BUCHUNG');
    const footer = lines.slice(at + 3).filter((l) => l.page === 1);
    const second = lines.filter((l) => l.page === 2);
    const head = second.slice(0, second.findIndex((l) => l.text === 'STEUERLICHE DETAILS'));
    const booking = lines.slice(at, at + 3).map((l) => ({ ...l, page: 2 }));
    return [...lines.slice(0, at), ...footer, ...head, ...booking];
  };

  test('die Buchung darf auf Seite 2 stehen', () => {
    expect(tradeRepublicLists.parse(bookingOnSecondPage()))
      .toEqual(tradeRepublicLists.parse(linesOf('trade-republic', 'zinsen-2025-06.items.json')));
  });

  test('Buchung auf Seite 2: ein Betrag zwischen den Seiten wird nicht übergangen', () => {
    const lines = bookingOnSecondPage();
    const at = lines.findIndex((l) => l.text === 'BUCHUNG');
    lines.splice(at, 0, { ...lines.find((l) => l.text.startsWith('Cash'))!, page: 2 });
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('unreadable_line');
  });

  test('ohne Satzwechsel: die Summe der Ertragszeilen wird geprüft', () => {
    const lines = linesOf('trade-republic', 'zinsen-2024-04.items.json');
    mutate(lines, '30,00 EUR', '30,01 EUR', 'Cash');
    expect(rejectionOf(() => tradeRepublicLists.parse(lines)).reason).toBe('document_mismatch');
  });

  test('Dividende in der Übersicht ohne eigenen Abschnitt: unvollständig', () => {
    const lines = linesOf('trade-republic', 'zinsen-2025-06.items.json');
    mutate(lines, '0,00 EUR', '1,00 EUR', 'Geldmarkt');
    const from = lines.findIndex((l) => l.text.replace(/\s+/g, ' ') === 'ABRECHNUNG - DIVIDENDE');
    const to = lines.findIndex((l) => l.text === 'BUCHUNG');
    const cut = [...lines.slice(0, from), ...lines.slice(to)];
    expect(rejectionOf(() => tradeRepublicLists.parse(cut, { sums: false })).reason).toBe('truncated');
  });
});
