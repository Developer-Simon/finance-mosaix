import { describe, expect, test } from 'vitest';
import { groupLines } from '../../anonymize/src/lines.ts';
import type { Line, PageText, TextItem } from '../../anonymize/src/types.ts';
import { tradeRepublic } from '../src/statements/parsers/trade-republic.ts';
import { readStatement } from '../src/statements/read.ts';
import { linesOf as fixtureLines, mutate, pdf, readOk, rejectionOf } from './statement-fixtures.ts';

const linesOf = (file: string) => fixtureLines('trade-republic', file);

// Zelle: Text und x-Position; Zeilen werden von oben nach unten gesetzt.
type Cell = [string, number];
type Row = {
  newPage?: boolean;
  date?: string;
  typ?: string;
  desc?: string;
  amounts?: [string, string];
};
type Spec = {
  period?: string;
  opening: string;
  income: string;
  expense: string;
  closing: string;
  rows?: Row[];
  /** Zeilen nach der Tabelle, z. B. weitere Übersichten. */
  tail?: Cell[][];
};

// Baut Zeilen wie aus dem Fixture: gleiche x-Werte für Kopf, Übersicht, Tabelle.
function trLines(spec: Spec): Line[] {
  const pages: TextItem[][] = [[]];
  let y = 800;
  const put = (cells: Cell[]): void => {
    for (const [str, x] of cells) {
      pages[pages.length - 1]!.push({ str, x, y, fontSize: 8, width: str.length * 4.5 });
    }
    y -= 12;
  };
  const head = (): void => {
    put([['TRADE REPUBLIC BANK', 75]]);
    put([['Beispielallee', 75], ['1', 125], ['12345', 135], ['MUSTERSTADT', 162]]);
  };
  const tableHead = (): void => {
    put([['DATUM TYP', 75], ['BESCHREIBUNG', 165], ['ZAHLUNGSEINGANGZAHLUNGSAUSGANG', 330], ['SALDO', 545]]);
  };

  head();
  put([[spec.period ?? '01 Mär. 2025 - 31 Mär. 2025', 375]]);
  put([['IBAN', 375], ['DE21123456780000012345', 420]]);
  put([['KONTOÜBERSICHT', 75]]);
  put([
    ['Verrechnungskonto', 75],
    [spec.opening, 160],
    [spec.income, 235],
    [spec.expense, 340],
    [spec.closing, 490],
  ]);

  if (spec.rows !== undefined) {
    put([['UMSATZÜBERSICHT', 75]]);
    tableHead();
    for (const r of spec.rows) {
      if (r.newPage) {
        pages.push([]);
        y = 800;
        head();
        tableHead();
      }
      const cells: Cell[] = [];
      if (r.date !== undefined) cells.push([r.date, 75]);
      if (r.typ !== undefined) cells.push([r.typ, 105]);
      if (r.desc !== undefined) cells.push([r.desc, 165]);
      if (r.amounts !== undefined) {
        cells.push([r.amounts[0], 443], [r.amounts[1], 498]);
      }
      put(cells);
    }
    for (const cells of spec.tail ?? []) put(cells);
  }

  return pages.flatMap((items, i) => groupLines({ width: 595, height: 842, items } as PageText, i + 1));
}

const TR_IBAN = 'DE21123456780000012345';

describe('Trade Republic: Lesen', () => {
  test('reads March', async () => {
    const st = await readOk('trade-republic', 'kontoauszug-2025-03-ok.pdf');
    expect(st.parser).toBe('trade-republic');
    expect(st.omitted).toEqual(['Wertpapiere']);
    expect(st.accounts).toHaveLength(1);

    const acc = st.accounts[0]!;
    expect(acc).toMatchObject({
      iban: TR_IBAN,
      institution: 'Trade Republic',
      kind: 'broker_cash',
      name: 'Verrechnungskonto',
      from: '2025-03-01',
      to: '2025-03-31',
      openingCents: 7830009,
      closingCents: 116062236,
    });
    expect(acc.lines).toHaveLength(14);

    expect(acc.lines[0]).toMatchObject({
      bookingDate: '2025-03-03',
      valueDate: '2025-03-03',
      cents: -6430,
      counterparty: 'Stadtwerke Musterhaus',
      counterpartyIban: null,
      operation: 'Lastschrift',
      purpose: '',
      rawText: 'Lastschrift Stadtwerke Musterhaus',
    });
    expect(acc.lines[2]!.cents).toBe(210000);
    expect(acc.lines[9]!.cents).toBe(108000000);
    expect(acc.lines[13]).toMatchObject({ bookingDate: '2025-03-28', cents: 120 });
  });

  test('a second description line goes to purpose and raw text', async () => {
    const st = await readOk('trade-republic', 'kontoauszug-2025-03-ok.pdf');
    const line = st.accounts[0]!.lines.find((l) => l.bookingDate === '2025-03-12')!;
    expect(line).toMatchObject({
      counterparty: 'Tankstelle Muster',
      purpose: 'Sonnenweg 4',
      rawText: 'Kartentransaktion Tankstelle Muster\nSonnenweg 4',
    });
  });

  test('page heads, footers and securities stay out of the lines', async () => {
    const st = await readOk('trade-republic', 'kontoauszug-2025-03-ok.pdf');
    const raws = st.accounts.flatMap((a) => a.lines.map((l) => l.rawText));
    for (const raw of raws) {
      for (const word of ['TRADE REPUBLIC', 'Erstellt', 'Seite', 'ISIN']) {
        expect(raw).not.toContain(word);
      }
    }
  });

  test('rejects a wrong amount with its line', async () => {
    const result = await readStatement(pdf('trade-republic', 'kontoauszug-2025-03-balance-error.pdf'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejection).toEqual({ reason: 'balance_mismatch', page: 1, line: 16 });
  });

  test('rejects a cut document', async () => {
    const result = await readStatement(pdf('trade-republic', 'kontoauszug-2025-03-truncated.pdf'));
    expect(result.ok ? null : result.rejection.reason).toBe('truncated');
  });

  test('rejects a last page that is not the final one', () => {
    const lines = linesOf('kontoauszug-2025-03-ok.items.json').filter((l) => l.page !== 5);
    expect(rejectionOf(() => tradeRepublic.parse(lines)).reason).toBe('truncated');
  });

  test('rejects an unreadable amount and a date outside the period', () => {
    const amount = linesOf('kontoauszug-2025-03-ok.items.json');
    mutate(amount, '64,30 €', '64,3O €', 'Stadtwerke');
    expect(rejectionOf(() => tradeRepublic.parse(amount))).toMatchObject({
      reason: 'unreadable_line',
      page: 1,
      line: 13,
    });

    const date = linesOf('kontoauszug-2025-03-ok.items.json');
    const k = date.findIndex((l) => l.items.some((it) => it.str === '14'));
    const yearLine = date.slice(k).find((l) => l.items.some((it) => it.str === '2025'))!;
    yearLine.items.find((it) => it.str === '2025')!.str = '2024';
    expect(rejectionOf(() => tradeRepublic.parse(date)).reason).toBe('unreadable_line');
  });
});

describe('Trade Republic: Aufbau', () => {
  test('a month without transactions is valid', () => {
    const lines = trLines({ opening: '1.000,00 €', income: '0,00 €', expense: '0,00 €', closing: '1.000,00 €' });
    const st = tradeRepublic.parse(lines);
    expect(st.accounts[0]!.lines).toEqual([]);
    expect(st.accounts[0]!.openingCents).toBe(100000);
    expect(st.accounts[0]!.closingCents).toBe(100000);
  });

  test('an amount inside the description is ignored', () => {
    const lines = trLines({
      opening: '1.000,00 €',
      income: '0,00 €',
      expense: '5,00 €',
      closing: '995,00 €',
      rows: [{ date: '05 Mär. 2025', typ: 'Kartenzahlung', desc: 'Kartenzahlung 3,20 €', amounts: ['5,00 €', '995,00 €'] }],
    });
    const st = tradeRepublic.parse(lines);
    expect(st.accounts[0]!.lines).toHaveLength(1);
    expect(st.accounts[0]!.lines[0]).toMatchObject({ cents: -500, counterparty: 'Kartenzahlung 3,20 €' });
  });

  test('a booking split by a page break stays one booking', () => {
    const lines = trLines({
      opening: '1.000,00 €',
      income: '0,00 €',
      expense: '64,30 €',
      closing: '935,70 €',
      rows: [
        { date: '03 Mär.', typ: 'Lastschrift', desc: 'Stadtwerke Musterhaus', amounts: ['64,30 €', '935,70 €'] },
        { newPage: true, date: '2025', desc: 'Zweite Zeile' },
      ],
    });
    const st = tradeRepublic.parse(lines);
    expect(st.accounts[0]!.lines).toHaveLength(1);
    expect(st.accounts[0]!.lines[0]).toMatchObject({
      bookingDate: '2025-03-03',
      cents: -6430,
      counterparty: 'Stadtwerke Musterhaus',
      purpose: 'Zweite Zeile',
      rawText: 'Lastschrift Stadtwerke Musterhaus\nZweite Zeile',
    });
  });

  test('a balance below zero keeps the signs', () => {
    const lines = trLines({
      opening: '10,00 €',
      income: '5,00 €',
      expense: '25,00 €',
      closing: '-10,00 €',
      rows: [
        { date: '05 Mär. 2025', typ: 'Überweisung', desc: 'Ausgang', amounts: ['25,00 €', '-15,00 €'] },
        { date: '06 Mär. 2025', typ: 'Überweisung', desc: 'Eingang', amounts: ['5,00 €', '-10,00 €'] },
      ],
    });
    const st = tradeRepublic.parse(lines);
    expect(st.accounts[0]!.lines.map((l) => l.cents)).toEqual([-2500, 500]);
    expect(st.accounts[0]!.closingCents).toBe(-1000);
  });

  // Datum in einer Zeile; alle Monatswörter des Dokuments.
  test.each([
    ['Jan.', '01'],
    ['Feb.', '02'],
    ['März', '03'],
    ['Apr.', '04'],
    ['Mai', '05'],
    ['Juni', '06'],
    ['Jun.', '06'],
    ['Juli', '07'],
    ['Aug.', '08'],
    ['Sept.', '09'],
    ['Sep.', '09'],
    ['Okt.', '10'],
    ['Nov.', '11'],
    ['Dez.', '12'],
  ])('a date on one line and the months of a year are read (%s → %s)', (word, mm) => {
    const lines = trLines({
      period: `01 ${word} 2025 - 31 ${word} 2025`,
      opening: '0,00 €',
      income: '1,00 €',
      expense: '0,00 €',
      closing: '1,00 €',
      rows: [{ date: `05 ${word} 2025`, typ: 'Zinsen', desc: 'Zins', amounts: ['1,00 €', '1,00 €'] }],
    });
    const st = tradeRepublic.parse(lines);
    expect(st.accounts[0]!.lines[0]).toMatchObject({ bookingDate: `2025-${mm}-05`, cents: 100 });
  });
  test('a heading after the table ends it, even with a single amount below', () => {
    const lines = trLines({
      opening: '1.000,00 €',
      income: '0,00 €',
      expense: '5,00 €',
      closing: '995,00 €',
      rows: [{ date: '05 Mär. 2025', typ: 'Zinsen', desc: 'Zins', amounts: ['5,00 €', '995,00 €'] }],
      tail: [[['BARMITTELÜBERSICHT', 75]], [['Beispielbank', 75], ['35.000,00 €', 498]]],
    });
    const acc = tradeRepublic.parse(lines).accounts[0]!;
    expect(acc.lines).toHaveLength(1);
    expect(acc.lines[0]!.cents).toBe(-500);
  });
});
