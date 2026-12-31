import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DOCUMENT_PARSERS } from '../src/documents/parsers/index.ts';
import { PARSERS } from '../src/statements/parsers/index.ts';
import { textOf } from '../src/statements/parsers/text.ts';
import { checkBalances, readStatement } from '../src/statements/read.ts';
import type { Line } from '../../anonymize/src/types.ts';
import {
  linesOf as fixtureLines,
  mutate,
  pdf,
  readOk,
  rejectionOf,
} from './statement-fixtures.ts';

const linesOf = (file: string) => fixtureLines('comdirect', file);

const FIXTURES = path.join(__dirname, 'fixtures', 'statements');

// Erkennung liest den Text je Zeile; nach einer Änderung an Items wird er aus den Items neu gebildet.
const refreshed = (lines: ReturnType<typeof fixtureLines>) => lines.map((l) => ({ ...l, text: textOf(l.items) }));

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

  test('a booking that names another bank does not change the parser', () => {
    const cd = fixtureLines('comdirect', 'finanzreport-2025-03-ok.items.json');
    mutate(cd, 'Stadtwerke', 'TRADE REPUBLIC BANK', 'Stadtwerke');
    expect(PARSERS.find((p) => p.detect(refreshed(cd)))?.id).toBe('comdirect');

    const sc = fixtureLines('scalable', 'broker-2025-03-ok.items.json');
    mutate(sc, 'Einzahlung', 'comdirect', 'Einzahlung');
    mutate(sc, 'Verrechnungskonto', 'Finanzreport', 'Einzahlung');
    expect(PARSERS.find((p) => p.detect(refreshed(sc)))?.id).toBe('scalable');

    const tr = fixtureLines('trade-republic', 'kontoauszug-2025-03-ok.items.json');
    mutate(tr, 'Stadtwerke Musterhaus', 'Scalable Capital Bank', 'Stadtwerke Musterhaus');
    expect(PARSERS.find((p) => p.detect(refreshed(tr)))?.id).toBe('trade-republic');
  });

  test('an unknown document is unsupported', () => {
    // Ohne Bankmerkmal in der Kopfzeile erkennt kein Parser den Auszug.
    const lines = fixtureLines('scalable', 'broker-2025-03-ok.items.json');
    mutate(lines, 'Scalable Capital Bank • Beispielallee 1, 12345 Musterstadt', 'Musterbank', 'Scalable Capital');
    expect(PARSERS.filter((p) => p.detect(refreshed(lines)))).toEqual([]);
  });

  test('every fixture is claimed by exactly one parser', () => {
    for (const dir of ['comdirect', 'scalable', 'trade-republic']) {
      const files = fs.readdirSync(path.join(FIXTURES, dir)).filter((f) => f.endsWith('.items.json'));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const claimed = [...PARSERS, ...DOCUMENT_PARSERS].filter((p) => p.detect(fixtureLines(dir, file)));
        expect(claimed.length, `${dir}/${file}`).toBe(1);
      }
    }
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
    expect(rejectionOf(() => PARSERS[0]!.parse(lines)).reason).toBe('balance_mismatch');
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
    const rejection = JSON.parse(JSON.stringify(rejectionOf(() => PARSERS[0]!.parse(lines))));
    expect(Object.keys(rejection).sort()).toEqual(['line', 'page', 'reason']);
    expect(rejection).toMatchObject({ reason: 'unreadable_line', page: 2 });
    expect(typeof rejection.line).toBe('number');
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

describe('Lesen: Entwurf bei Summenfehler', () => {
  const broker = () => fixtureLines('scalable', 'broker-2025-03-ok.items.json');
  const parsedBroker = () => PARSERS.find((p) => p.detect(refreshed(broker())))!.parse(broker());

  test('a sum mismatch carries a draft with the read statement', async () => {
    expect(checkBalances(parsedBroker())).toBe(true);
    const off = parsedBroker();
    off.accounts[0]!.openingCents += 1;
    expect(checkBalances(off)).toBe(false);

    // Summenfehler aus der Prüfung am Ende des Lesens: Entwurf mit Hash und Auszug.
    const data = pdf('comdirect', 'finanzreport-2025-03-balance-error.pdf');
    const result = await readStatement(data);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejection).toEqual({ reason: 'balance_mismatch', page: null, line: null });
    expect(result.draft?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(checkBalances(result.draft!.statement)).toBe(false);
  });

  test('parser rejections carry no draft', async () => {
    const result = await readStatement(pdf('trade-republic', 'kontoauszug-2025-03-balance-error.pdf'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejection).toMatchObject({ reason: 'balance_mismatch', page: 1, line: 16 });
    expect(result.draft).toBeUndefined();
  });
});
