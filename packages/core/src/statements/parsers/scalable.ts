import type { BankAccountKind } from '../../balances/bankAccounts.ts';
import type { Line, TextItem } from '@mosaix/anonymize/types';
import type { ParsedStatement, StatementAccount, StatementLine, StatementParser } from '../types.ts';
import { amountsIn, failer, ibanOrNull, isBlank, isoDate, parseAmount, textOf, type Fail } from './text.ts';

// Toleranz in pt, mit der Items einer Spalte zugeordnet werden.
const TOL = 2;
// Zusatzzeilen beginnen bis so viele pt links von der Beschreibungsspalte.
const DESC_LEAD = 20;
// Zeitraum im Kopf, z. B. "Zeitraum 01.03.2025 - 31.03.2025".
const PERIOD = /Zeitraum\s+(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(\d{2})\.(\d{2})\.(\d{4})/;
const DATE_FULL = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const DATE_IN = /(\d{2})\.(\d{2})\.(\d{4})/;
const IBAN_IN = /[A-Z]{2}\d{2}[0-9A-Z]{11,30}/;
// Seitenzähler: im Kopf „Seite 1 / 2“, im Fuß steht „1 / 2“ am Zeilenende, auch ohne das Wort davor.
const PAGE_OF = /(?:Seite\s+(\d+)\s*\/\s*(\d+))|(?:(\d+)\s*\/\s*(\d+)\s*$)/;

type Cols = { buchung: number; wert: number; desc: number; betrag: number };
type Opening = { iso: string; cents: number; index: number };
type Booking = { line: number; bookingDate: string; valueDate: string; cents: number; desc: string[] };

function lastNonBlankIndex(items: TextItem[]): number {
  for (let j = items.length - 1; j >= 0; j--) {
    if (!isBlank(items[j]!)) return j;
  }
  return -1;
}

// Text einer Zeile aus den Items; Line.text wird nicht benutzt, damit die Items die einzige Quelle sind.
function textOfLine(line: Line): string {
  return textOf(line.items);
}

function firstNonBlankIndex(items: TextItem[]): number {
  return items.findIndex((it) => !isBlank(it));
}

function isTableHeader(text: string): boolean {
  const t = text.trimStart();
  return t.startsWith('Buchung') && t.includes('Wertstellung') && t.includes('Betrag');
}

export const scalable: StatementParser = {
  id: 'scalable',
  detect: (lines) => {
    const first = lines.find((l) => l.page === 1);
    return (
      first !== undefined &&
      textOfLine(first).startsWith('Scalable Capital') &&
      lines.some((l) => textOfLine(l).startsWith('Kontostand am'))
    );
  },
  parse,
};

function parse(lines: Line[]): ParsedStatement {
  const fail: Fail = failer(lines);

  // Kopf vor der Tabelle; ohne Tabellenkopf ist der Auszug abgeschnitten.
  const tableIdx = lines.findIndex((l) => isTableHeader(textOfLine(l)));
  if (tableIdx < 0) return fail('truncated', null);

  let period: { from: string; to: string } | null = null;
  let iban: string | null = null;
  let name = '';
  const openings: Opening[] = [];
  for (let i = 0; i < tableIdx; i++) {
    const line = lines[i]!;
    const t = textOfLine(line).trim();
    const p = PERIOD.exec(t);
    if (p !== null && period === null) {
      period = { from: isoDate(p[1]!, p[2]!, p[3]!), to: isoDate(p[4]!, p[5]!, p[6]!) };
    }
    if (t.startsWith('Kontostand am')) {
      const d = DATE_IN.exec(t);
      const amounts = amountsIn(t);
      if (d === null || amounts.length !== 1) return fail('unreadable_line', tableIdx);
      openings.push({ iso: isoDate(d[1]!, d[2]!, d[3]!), cents: amounts[0]!, index: i });
    }
    if (iban === null) {
      // Konto-Zeile: Text vor der IBAN ist die Bezeichnung.
      const m = IBAN_IN.exec(t);
      const value = m === null ? null : ibanOrNull(m[0]);
      if (m !== null && value !== null) {
        iban = value;
        name = t.slice(0, m.index).trim();
      }
    }
  }
  if (period === null || iban === null || name === '' || openings.length !== 2) {
    return fail('unreadable_line', tableIdx);
  }
  const range = period;
  const [start, end] = openings.sort((a, b) => a.iso.localeCompare(b.iso));
  if (start!.iso !== range.from) return fail('unreadable_line', start!.index);
  if (end!.iso !== range.to) return fail('unreadable_line', end!.index);

  const kind: BankAccountKind | null = name === 'Verrechnungskonto'
    ? 'broker_cash'
    : name.startsWith('Tagesgeld')
      ? 'savings'
      : null;

  // Spalten aus den x-Werten der Kopfzeile.
  const header = lines[tableIdx]!;
  const col = (word: string): number => {
    const item = header.items.find((it) => it.str.trim() === word);
    if (item === undefined) return fail('unreadable_line', tableIdx);
    return item.x;
  };
  const cols: Cols = {
    buchung: col('Buchung'),
    wert: col('Wertstellung'),
    desc: col('Beschreibung'),
    betrag: col('Betrag'),
  };

  // Betrag am rechten Rand: letztes Item endet mit EUR und liegt rechts von der Betragsspalte.
  const amountItem = (items: TextItem[]): number => {
    const j = lastNonBlankIndex(items);
    if (j < 0) return -1;
    const it = items[j]!;
    return it.x + it.width >= cols.betrag && /EUR$/.test(it.str.trim()) ? j : -1;
  };

  // Tabelle bis zur Zusammenfassung, auch über Seiten. Fehlt diese Überschrift, endet die Tabelle an der ersten
  // Zeile ganz links mit einem Betrag am rechten Rand, aber ohne Buchungsdatum (Kontostand-Block).
  const endsTable = (items: TextItem[]): boolean => {
    const first = firstNonBlankIndex(items);
    if (first < 0 || items[first]!.x >= cols.desc - DESC_LEAD || amountItem(items) < 0) return false;
    return !DATE_FULL.test(textOf(items.filter((it) => it.x >= cols.buchung - TOL && it.x < cols.wert - TOL)));
  };
  const sumIdx = lines.findIndex(
    (l, i) => i > tableIdx && (textOfLine(l).startsWith('Zusammenfassung') || endsTable(l.items)),
  );
  const tableEnd = sumIdx < 0 ? lines.length : sumIdx;

  const bookings: Booking[] = [];
  let open: Booking | undefined;
  for (let i = tableIdx + 1; i < tableEnd; i++) {
    const items = lines[i]!.items;
    const first = firstNonBlankIndex(items);
    if (first < 0) continue;

    const amountAt = amountItem(items);
    const body = items.filter((_, k) => k !== amountAt);

    // Zusatzzeile: gehört zur letzten Buchung, ein Betrag am rechten Rand macht sie ungültig.
    if (items[first]!.x >= cols.desc - DESC_LEAD) {
      if (amountAt >= 0 || open === undefined) return fail('unreadable_line', i);
      const text = textOf(body.filter((it) => it.x >= cols.desc - DESC_LEAD));
      if (text !== '') open.desc.push(text);
      continue;
    }

    const bookingDate = textOf(body.filter((it) => it.x >= cols.buchung - TOL && it.x < cols.wert - TOL));
    const dateCell = DATE_FULL.exec(bookingDate);
    if (dateCell === null) {
      // Seitenkopf und -fuß, Zwischenzeilen: ohne Betrag überspringen.
      if (amountAt >= 0) return fail('unreadable_line', i);
      continue;
    }

    const valueDate = DATE_FULL.exec(textOf(body.filter((it) => it.x >= cols.wert - TOL && it.x < cols.desc - TOL)));
    const cents = amountAt >= 0 ? parseAmount(items[amountAt]!.str) : null;
    if (valueDate === null || cents === null) return fail('unreadable_line', i);

    const desc = textOf(body.filter((it) => it.x >= cols.desc - TOL));
    open = {
      line: i,
      bookingDate: isoDate(dateCell[1]!, dateCell[2]!, dateCell[3]!),
      valueDate: isoDate(valueDate[1]!, valueDate[2]!, valueDate[3]!),
      cents,
      desc: desc === '' ? [] : [desc],
    };
    bookings.push(open);
  }

  // Abschluss, in dieser Reihenfolge.
  let pageMark: RegExpExecArray | null = null;
  for (const line of lines) {
    const m = PAGE_OF.exec(textOfLine(line));
    if (m !== null) pageMark = m;
  }
  if (pageMark === null) return fail('truncated', null);
  if ((pageMark[1] ?? pageMark[3]) !== (pageMark[2] ?? pageMark[4])) return fail('truncated', null);

  // Ältere Auszüge haben keinen Block „Kontostand“ am Ende. Dann gilt der Endstand aus dem Kopf; die Summe der
  // Umsätze prüft read.ts, abgeschnittene Dokumente fallen über den Seitenzähler auf.
  let closing: number | null = null;
  let closingIdx = -1;
  for (let i = sumIdx < 0 ? lines.length : sumIdx; i < lines.length; i++) {
    const t = textOfLine(lines[i]!);
    if (!t.includes('Kontostand')) continue;
    const amounts = amountsIn(t);
    if (amounts.length === 1) {
      closing = amounts[0]!;
      closingIdx = i;
      break;
    }
  }
  if (closing !== null && closing !== end!.cents) return fail('balance_mismatch', closingIdx);

  const lineOut: StatementLine[] = bookings.map((b) => {
    if (b.bookingDate < range.from || b.bookingDate > range.to) return fail('unreadable_line', b.line);
    return {
      bookingDate: b.bookingDate,
      valueDate: b.valueDate,
      cents: b.cents,
      counterparty: b.desc[0] ?? null,
      counterpartyIban: null,
      operation: '',
      purpose: b.desc.slice(1).join(' '),
      rawText: b.desc.join('\n'),
    };
  });

  const account: StatementAccount = {
    iban,
    institution: 'Scalable Capital',
    kind,
    name,
    from: range.from,
    to: range.to,
    openingCents: start!.cents,
    closingCents: end!.cents,
    lines: lineOut,
  };
  return { parser: 'scalable', accounts: [account], omitted: [] };
}
