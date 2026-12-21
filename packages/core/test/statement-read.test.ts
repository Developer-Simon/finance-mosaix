import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { groupLines } from '../../anonymize/src/lines.ts';
import type { Line, PageText } from '../../anonymize/src/types.ts';
import { PARSERS } from '../src/statements/parsers/index.ts';
import { StatementRejectedError } from '../src/statements/types.ts';
import { readStatement } from '../src/statements/read.ts';

const FIXTURES = path.join(__dirname, 'fixtures', 'statements');
const COMDIRECT = path.join(FIXTURES, 'comdirect');

function pdf(dir: string, name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, dir, name)));
}

// Zeilen aus den extrahierten Items (gleiche Gruppierung wie beim Lesen der PDF).
function linesOf(file: string): Line[] {
  const pages = JSON.parse(fs.readFileSync(path.join(COMDIRECT, file), 'utf8')) as PageText[];
  return pages.flatMap((page, i) => groupLines(page, i + 1));
}

// Ändert ein Item (Text "find") in der Zeile, deren Text "from" enthält.
function mutate(lines: Line[], find: string, replace: string, from: string): void {
  const line = lines.find((l) => l.items.some((it) => it.str === find) && l.text.includes(from));
  if (line === undefined) throw new Error('Testzeile fehlt');
  const item = line.items.find((it) => it.str === find);
  if (item === undefined) throw new Error('Testitem fehlt');
  item.str = replace;
}

async function readOk(dir: string, name: string) {
  const result = await readStatement(pdf(dir, name));
  if (!result.ok) throw new Error(`abgelehnt: ${result.rejection.reason}`);
  return result.statement;
}

describe('comdirect: Lesen', () => {
  test('reads March: giro and savings', async () => {
    const st = await readOk('comdirect', 'finanzreport-2025-03-ok.pdf');
    expect(st.parser).toBe('comdirect');
    expect(st.omitted).toEqual(['Depot']);
    expect(st.accounts).toHaveLength(2);

    const [giro, savings] = st.accounts;
    expect(giro).toMatchObject({
      iban: 'DE89370400440532013000',
      institution: 'comdirect',
      kind: 'giro',
      from: '2025-03-01',
      to: '2025-04-01',
      openingCents: 100000,
      closingCents: 217330,
    });
    expect(giro!.lines).toHaveLength(6);

    const first = giro!.lines[0]!;
    expect(first).toMatchObject({
      bookingDate: '2025-03-03',
      valueDate: '2025-03-03',
      cents: -6430,
      counterparty: 'Stadtwerke Musterhaus',
      operation: 'Lastschrift',
    });
    expect(first.counterpartyIban?.startsWith('DE58')).toBe(true);
    expect(first.purpose).toContain('Abschlag 03/2025');
    expect(first.purpose).toContain('NOTPROVIDED');

    expect(savings).toMatchObject({
      iban: 'DE62370400440532013001',
      name: 'Tagesgeld PLUS-Konto',
      kind: 'savings',
      openingCents: 500000,
      closingCents: 500410,
    });
    expect(savings!.lines).toHaveLength(1);
  });

  test('continues a section over the page break without swallowing page headers', async () => {
    const st = await readOk('comdirect', 'finanzreport-2025-03-ok.pdf');
    const raws = st.accounts.flatMap((a) => a.lines.map((l) => l.rawText));
    for (const raw of raws) {
      for (const word of ['Finanzreport', 'Kundennummer', 'Buchungstag', 'Valuta']) {
        expect(raw).not.toContain(word);
      }
    }
    // Die Umsätze nach dem Seitenwechsel gehören zum Girokonto.
    expect(st.accounts[0]!.lines.map((l) => l.bookingDate)).toContain('2025-03-20');
  });

  test('reads April: savings without movements', async () => {
    const st = await readOk('comdirect', 'finanzreport-2025-04-ok.pdf');
    const savings = st.accounts.find((a) => a.kind === 'savings')!;
    expect(savings.lines).toEqual([]);
    expect(savings.openingCents).toBe(500410);
    expect(savings.closingCents).toBe(500410);
  });

  test('reads May: identical lines stay two lines, transfer IBANs point at each other', async () => {
    const st = await readOk('comdirect', 'finanzreport-2025-05-ok.pdf');
    const giro = st.accounts.find((a) => a.kind === 'giro')!;
    const savings = st.accounts.find((a) => a.kind === 'savings')!;

    const bakery = giro.lines.filter((l) => l.bookingDate === '2025-05-08' && l.cents === -320);
    expect(bakery).toHaveLength(2);
    expect(bakery[0]!.rawText).toBe(bakery[1]!.rawText);

    const toSavings = giro.lines.find((l) => l.cents === -50000)!;
    expect(toSavings.counterpartyIban).toBe(savings.iban);
    const fromSavings = savings.lines.find((l) => l.cents === 50000)!;
    expect(fromSavings.counterpartyIban).toBe(giro.iban);
  });

  test('trailing minus and wide amounts are read', () => {
    const lines = linesOf('finanzreport-2025-03-ok.items.json');
    mutate(lines, '-12,40', '12,40-', 'Kartenzahlung');
    const { parse } = PARSERS[0]!;
    const parsed = parse(lines);
    const giro = parsed.accounts[0]!;
    expect(giro.lines.find((l) => l.purpose.includes('Kartenzahlung'))!.cents).toBe(-1240);
    expect(giro.lines.find((l) => l.purpose.includes('Rücklage') && l.cents > 0)!.cents).toBe(12500000);
  });

  test.each([
    ['finanzreport-2025-03-balance-error.pdf', 'balance_mismatch'],
    ['finanzreport-2025-03-truncated.pdf', 'truncated'],
  ])('rejects %s', async (name, reason) => {
    const result = await readStatement(pdf('comdirect', name));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejection.reason).toBe(reason);
  });

  test('rejects other banks', async () => {
    const tr = await readStatement(pdf('trade-republic', 'kontoauszug-2025-03-ok.pdf'));
    const sc = await readStatement(pdf('scalable', 'broker-2025-03-ok.pdf'));
    expect(tr.ok ? null : tr.rejection.reason).toBe('unsupported');
    expect(sc.ok ? null : sc.rejection.reason).toBe('unsupported');
  });

  test('rejects non-PDF bytes and damaged PDFs', async () => {
    const notPdf = await readStatement(new TextEncoder().encode('Kein PDF'));
    expect(notPdf.ok ? null : notPdf.rejection.reason).toBe('not_pdf');
    const damaged = await readStatement(new TextEncoder().encode('%PDF-1.4\nkaputt'));
    expect(damaged.ok ? null : damaged.rejection.reason).toBe('damaged');
  });

  test('rejects a closing balance that differs from the overview', () => {
    const lines = linesOf('finanzreport-2025-03-ok.items.json');
    mutate(lines, '+2.173,30', '+2.173,31', 'Neuer');
    expect(() => PARSERS[0]!.parse(lines)).toThrow(StatementRejectedError);
    try {
      PARSERS[0]!.parse(lines);
    } catch (err) {
      expect((err as StatementRejectedError).rejection.reason).toBe('balance_mismatch');
    }
  });

  test('ignores the page footer inside an open section', () => {
    const lines = linesOf('finanzreport-2025-03-ok.items.json');
    const at = lines.findIndex((l) => l.text.includes('Stadtwerke'));
    const item = (str: string, x: number, width: number) => ({ str, x, y: 0, fontSize: 8, width });
    const footer: Line = {
      page: lines[at]!.page,
      items: [item('comdirect', 57, 30), item(' ', 87, 380), item('USt-ID: DE 137 218 896', 474, 80)],
      text: 'comdirect\t\tUSt-ID: DE 137 218 896',
      starts: [0],
    };
    lines.splice(at + 1, 0, footer, { ...footer, items: [item('60940 Musterstadt', 57, 60)], text: '60940 Musterstadt' });
    expect(() => PARSERS[0]!.parse(lines)).not.toThrow();
  });

  test('rejects an unreadable booking line with page and line only', () => {
    const lines = linesOf('finanzreport-2025-03-ok.items.json');
    mutate(lines, '-64,30', '-64,3O', 'Stadtwerke');
    try {
      PARSERS[0]!.parse(lines);
      throw new Error('keine Ablehnung');
    } catch (err) {
      expect(err).toBeInstanceOf(StatementRejectedError);
      const rejection = JSON.parse(JSON.stringify((err as StatementRejectedError).rejection));
      expect(Object.keys(rejection).sort()).toEqual(['line', 'page', 'reason']);
      expect(rejection).toMatchObject({ reason: 'unreadable_line', page: 2 });
      expect(typeof rejection.line).toBe('number');
    }
  });

  test('the input bytes stay usable after reading', async () => {
    const data = pdf('comdirect', 'finanzreport-2025-03-ok.pdf');
    const size = data.byteLength;
    const first = await readStatement(data);
    expect(first.ok).toBe(true);
    expect(data.byteLength).toBe(size);
    expect(size).toBeGreaterThan(0);
    const second = await readStatement(data);
    expect(second.ok).toBe(true);
  });
});

describe('Lesen: Hash', () => {
  test('returns the sha256 of the input', async () => {
    const data = pdf('comdirect', 'finanzreport-2025-04-ok.pdf');
    const result = await readStatement(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
