import { describe, expect, test } from 'vitest';
import { PARSERS } from '../src/statements/parsers/index.ts';
import { scalable } from '../src/statements/parsers/scalable.ts';
import { readStatement } from '../src/statements/read.ts';
import { linesOf as fixtureLines, mutate, pdf, readOk, rejectionOf } from './statement-fixtures.ts';
import type { Line } from '../../anonymize/src/types.ts';

const linesOf = (file: string) => fixtureLines('scalable', file);

describe('Scalable Capital: Lesen', () => {
  test('reads the clearing account', async () => {
    const st = await readOk('scalable', 'broker-2025-03-ok.pdf');
    expect(st.parser).toBe('scalable');
    expect(st.omitted).toEqual([]);
    expect(st.accounts).toHaveLength(1);

    const account = st.accounts[0]!;
    expect(account).toMatchObject({
      iban: 'DE16123456780000098765',
      institution: 'Scalable Capital',
      kind: 'broker_cash',
      name: 'Verrechnungskonto',
      from: '2025-03-01',
      to: '2025-03-31',
      openingCents: 101457,
      closingCents: 777373,
    });
    expect(account.lines).toHaveLength(4);

    expect(account.lines[1]).toMatchObject({
      bookingDate: '2025-03-10',
      valueDate: '2025-03-12',
      cents: -30000,
      counterparty: 'Kauf Beispiel Welt ETF',
      operation: '',
      purpose: 'Ausführung 2,5 Stück Kurs 123,40',
      rawText: 'Kauf Beispiel Welt ETF\nAusführung 2,5 Stück Kurs 123,40',
    });
  });

  test('reads savings by the label at the IBAN', async () => {
    const st = await readOk('scalable', 'tagesgeld-2025-03-ok.pdf');
    const account = st.accounts[0]!;
    expect(account).toMatchObject({
      iban: 'DE81100200300000054321',
      kind: 'savings',
      name: 'Tagesgeld',
      openingCents: 10141479,
      closingCents: 160045661,
    });
    expect(account.lines).toHaveLength(5);
    expect(account.lines[0]!.cents).toBe(150000000);
  });

  test('an unknown label leaves the kind open', () => {
    const lines = linesOf('tagesgeld-2025-03-ok.items.json');
    mutate(lines, 'Tagesgeld', 'Konto', 'DE81100200300000054321');
    const account = scalable.parse(lines).accounts[0]!;
    expect(account.kind).toBeNull();
    expect(account.name).toBe('Konto');
    expect(account.lines.find((l) => l.purpose === '' && l.counterparty === 'Zinsgutschrift Tagesgeld')).toBeDefined();
  });

  test('rejects a wrong amount and a cut document', async () => {
    const wrong = await readStatement(pdf('scalable', 'broker-2025-03-balance-error.pdf'));
    expect(wrong.ok ? null : wrong.rejection.reason).toBe('balance_mismatch');
    const cut = await readStatement(pdf('scalable', 'broker-2025-03-truncated.pdf'));
    expect(cut.ok ? null : cut.rejection.reason).toBe('truncated');
  });

  test('rejects a summary that differs from the head', () => {
    const lines = linesOf('broker-2025-03-ok.items.json');
    mutate(lines, '7.773,73 EUR', '7.773,74 EUR', 'zum 31.03.2025');
    const rejection = rejectionOf(() => scalable.parse(lines));
    expect(rejection).toMatchObject({ reason: 'balance_mismatch', page: 2 });
  });

  test('rejects an unreadable amount, a missing amount and a date outside the period', () => {
    const unreadable = linesOf('broker-2025-03-ok.items.json');
    mutate(unreadable, '-300,00 EUR', '-300,0O EUR', 'Welt');
    expect(rejectionOf(() => scalable.parse(unreadable))).toMatchObject({ reason: 'unreadable_line', page: 1 });

    const missing = linesOf('broker-2025-03-ok.items.json');
    mutate(missing, '-300,00 EUR', '', 'Welt');
    expect(rejectionOf(() => scalable.parse(missing))).toMatchObject({ reason: 'unreadable_line', page: 1 });

    const outside = linesOf('broker-2025-03-ok.items.json');
    mutate(outside, '10.03.2025', '10.04.2025', 'Welt');
    const rejection = rejectionOf(() => scalable.parse(outside));
    expect(rejection).toMatchObject({ reason: 'unreadable_line', page: 1 });
    expect(typeof rejection.line).toBe('number');
  });

  test('a month without transactions is valid', () => {
    const all = linesOf('broker-2025-03-ok.items.json');
    const header = all.findIndex((l) => l.text.trimStart().startsWith('Buchung'));
    const summary = all.findIndex((l) => l.text.trimStart().startsWith('Zusammenfassung'));
    const lines = [...all.slice(0, header + 1), ...all.slice(summary)];
    mutate(lines, '7.773,73 EUR', '1.014,57 EUR', 'Kontostand am 31.03.2025');
    mutate(lines, '7.773,73 EUR', '1.014,57 EUR', 'zum 31.03.2025');
    const account = scalable.parse(lines).accounts[0]!;
    expect(account.lines).toEqual([]);
    expect(account.openingCents).toBe(account.closingCents);
  });

  test('an amount inside the description is ignored', () => {
    const lines = linesOf('broker-2025-03-ok.items.json');
    const ausfuehrung = lines.find((l) => l.text.trimStart().startsWith('Ausführung'))!;
    const extra: Line = {
      page: ausfuehrung.page,
      text: 'Gebühr 0,99 EUR',
      starts: [0],
      items: [{ ...ausfuehrung.items[0]!, str: 'Gebühr 0,99 EUR' }],
    };
    lines.splice(lines.indexOf(ausfuehrung) + 1, 0, extra);
    const account = scalable.parse(lines).accounts[0]!;
    expect(account.lines[1]!.cents).toBe(-30000);
    expect(account.lines[1]!.purpose).toContain('Gebühr 0,99 EUR');
  });

  test('a page counter without the word before it is read', () => {
    const lines = linesOf('broker-2025-03-ok.items.json');
    for (const l of lines) for (const it of l.items) it.str = it.str.replace(/Seite\s+/, '');
    expect(scalable.parse(lines).accounts[0]!.lines).toHaveLength(4);
  });

  test('a missing summary heading ends the table at the closing balance block', () => {
    const lines = linesOf('broker-2025-03-ok.items.json');
    for (const l of lines) for (const it of l.items) if (it.str === 'Zusammenfassung') it.str = 'Abschluss';
    const account = scalable.parse(lines).accounts[0]!;
    expect(account.lines).toHaveLength(4);
    expect(account.closingCents).toBe(777373);
  });

  test('an older statement without a closing block takes the closing balance from the head', () => {
    const all = linesOf('broker-2025-03-ok.items.json');
    const lines = all.filter((l) => !/Zusammenfassung|^zum 31\.03\.2025/.test(l.text.trim()));
    expect(lines.length).toBe(all.length - 2);
    const account = scalable.parse(lines).accounts[0]!;
    expect(account.lines).toHaveLength(4);
    expect(account.closingCents).toBe(777373);
  });

  test('a table continued on page 2 is read', () => {
    const lines = linesOf('broker-2025-03-ok.items.json');
    const start = lines.findIndex((l) => l.text.startsWith('21.03.2025'));
    const end = lines.findIndex((l) => l.text.includes('Ausführung 3,1'));
    const moved = lines.splice(start, end - start + 1);
    for (const l of moved) l.page = 2;
    lines.splice(lines.findIndex((l) => l.text.trimStart().startsWith('Zusammenfassung')), 0, ...moved);

    const account = scalable.parse(lines).accounts[0]!;
    expect(account.lines.map((l) => l.bookingDate)).toEqual(['2025-03-03', '2025-03-10', '2025-03-17', '2025-03-21']);
    expect(account.lines[3]!.cents).toBe(-7270);
  });
});

describe('Scalable Capital: Erkennung', () => {
  test('is the third parser', () => {
    expect(PARSERS.map((p) => p.id)).toEqual(['comdirect', 'trade-republic', 'scalable']);
    expect(scalable.id).toBe('scalable');
  });
});
