import type { Line, TextItem } from '@mosaix/anonymize/types';
import type { ParsedStatement, StatementAccount, StatementLine, StatementParser } from '../types.ts';
import { amountsIn, failer, ibanIn, isoDate, textOf, type Fail } from './text.ts';

// Toleranz in pt, mit der Items einer Spalte zugeordnet werden.
const TOL = 5;
const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mär: '03',
  märz: '03',
  apr: '04',
  mai: '05',
  jun: '06',
  juni: '06',
  jul: '07',
  juli: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  okt: '10',
  nov: '11',
  dez: '12',
};
// Zeitraum im Kopf, z. B. "01 Mär. 2025 - 31 Mär. 2025".
const PERIOD = /(\d{1,2})\s+(\p{L}+\.?)\s+(\d{4})\s*[-–]\s*(\d{1,2})\s+(\p{L}+\.?)\s+(\d{4})/u;
const PAGE_OF = /Seite\s+(\d+)\s+von\s+(\d+)/;

type Overview = { name: string; opening: number; income: number; expense: number; closing: number };
type Cols = { typ: number; desc: number; amount: number };
type Booking = {
  day: string | null;
  month: string | null;
  year: string | null;
  typ: string[];
  desc: string[];
  betrag: number | null;
  cents: number | null;
  line: number; // Index der Betragszeile in lines, -1 ohne Betragszeile
};

// Monatsname aus dem Dokument ("Mär.", "März", "Sept.") als MM, sonst null.
function monthOf(word: string): string | null {
  return MONTHS[word.replace(/\.$/, '').toLowerCase()] ?? null;
}

function dateOf(day: string, word: string, year: string): string | null {
  const mm = monthOf(word);
  return mm === null ? null : isoDate(day.padStart(2, '0'), mm, year);
}

// Spaltenköpfe der Umsatztabelle; x von TYP innerhalb des Items "DATUM TYP".
function headerCols(line: Line, i: number, fail: Fail): Cols {
  const typ = line.items.find((it) => it.str.includes('TYP'));
  const desc = line.items.find((it) => it.str.trim() === 'BESCHREIBUNG');
  const amount = line.items.find((it) => it.str.trim().startsWith('ZAHLUNGSEINGANG'));
  if (typ === undefined || desc === undefined || amount === undefined) return fail('unreadable_line', i);
  return {
    typ: typ.x + (typ.width * typ.str.indexOf('TYP')) / typ.str.length,
    desc: desc.x,
    amount: amount.x,
  };
}

function itemsBetween(items: TextItem[], from: number, to: number): TextItem[] {
  return items.filter((it) => it.x >= from && it.x < to);
}

export const tradeRepublic: StatementParser = {
  id: 'trade-republic',
  detect: (lines) =>
    lines.some((l) => l.text.includes('TRADE REPUBLIC')) &&
    lines.some((l) => l.text.trimStart().startsWith('KONTOÜBERSICHT')),
  parse,
};

function parse(lines: Line[]): ParsedStatement {
  const fail: Fail = failer(lines);

  // Kopf vor der Übersicht: Zeitraum und erste gültige IBAN.
  const overIdx = lines.findIndex((l) => l.text.trimStart().startsWith('KONTOÜBERSICHT'));
  if (overIdx < 0) return fail('unsupported', null);
  let period: { from: string; to: string } | null = null;
  let iban: string | null = null;
  for (const line of lines.slice(0, overIdx)) {
    if (period === null) {
      const m = PERIOD.exec(line.text);
      if (m !== null) {
        const from = dateOf(m[1]!, m[2]!, m[3]!);
        const to = dateOf(m[4]!, m[5]!, m[6]!);
        if (from !== null && to !== null) period = { from, to };
      }
    }
    if (iban === null) iban = ibanIn(line);
  }
  if (period === null || iban === null) return fail('unreadable_line', overIdx);
  const range = period;

  const omitted: string[] = [];
  const addOmitted = (name: string): void => {
    if (!omitted.includes(name)) omitted.push(name);
  };

  let overview: Overview | null = null;
  let cols: Cols | null = null;
  let tableActive = false;
  let sawTable = false;
  let pageNo = -1;
  let saldo = 0;
  const bookings: Booking[] = [];

  for (let i = overIdx + 1; i < lines.length; i++) {
    const line = lines[i]!;
    // Auf jeder neuen Seite ist die Tabelle inaktiv, bis ihr Kopf wieder kommt.
    if (line.page !== pageNo) {
      pageNo = line.page;
      tableActive = false;
    }
    const text = line.text.trim();

    if (/Erstellt\s*am/.test(text)) {
      tableActive = false;
      continue;
    }
    if (text.startsWith('WERTPAPIERE')) {
      tableActive = false;
      addOmitted('Wertpapiere');
      continue;
    }
    if (text.startsWith('DATUM') && text.includes('SALDO')) {
      if (overview === null) return fail('truncated', null);
      cols = headerCols(line, i, fail);
      tableActive = true;
      sawTable = true;
      continue;
    }

    // Übersicht: die erste Zeile mit vier Beträgen ist das Konto, weitere werden ausgelassen.
    if (!sawTable) {
      const amounts = amountsIn(line.text);
      if (amounts.length === 4) {
        const name = line.text.slice(0, line.text.search(/\d/)).trim();
        if (overview === null) {
          overview = {
            name,
            opening: amounts[0]!,
            income: amounts[1]!,
            expense: amounts[2]!,
            closing: amounts[3]!,
          };
          saldo = amounts[0]!;
        } else {
          addOmitted(name);
        }
      }
      continue;
    }

    if (!tableActive || cols === null) continue;
    const c = cols;
    const items = line.items;
    const dateText = textOf(items.filter((it) => it.x < c.typ - TOL));
    const typText = textOf(itemsBetween(items, c.typ - TOL, c.desc - TOL));
    const descText = textOf(itemsBetween(items, c.desc - TOL, c.amount - TOL));
    // Eine Überschrift in Großbuchstaben (z. B. weitere Übersichten nach den Umsätzen) beendet die Tabelle.
    if (/^[A-ZÄÖÜ]{4,}(\s+[A-ZÄÖÜ]{2,})*$/.test(dateText)) {
      tableActive = false;
      continue;
    }
    const amountText = textOf(items.filter((it) => it.x >= c.amount - TOL));
    const amounts = amountsIn(amountText);
    if (/\d/.test(amountText) && amounts.length !== 2) return fail('unreadable_line', i);

    const tokens = dateText === '' ? [] : dateText.split(' ');
    const other = tokens.some((t) => !/^\d{2}$/.test(t) && !/^\d{4}$/.test(t) && monthOf(t) === null);
    if (other) {
      // Fremder Text in der Datumsspalte: ohne Betrag überspringen, mit Betrag ablehnen.
      if (amounts.length === 2) return fail('unreadable_line', i);
      continue;
    }

    for (const tok of tokens) {
      const cur = bookings[bookings.length - 1];
      if (/^\d{2}$/.test(tok)) {
        // Neue Buchung nur, wenn die vorige Jahr und Betrag hat.
        if (cur !== undefined && (cur.year === null || cur.betrag === null)) return fail('unreadable_line', i);
        bookings.push({ day: tok, month: null, year: null, typ: [], desc: [], betrag: null, cents: null, line: -1 });
      } else if (/^\d{4}$/.test(tok)) {
        if (cur === undefined || cur.year !== null) return fail('unreadable_line', i);
        cur.year = tok;
      } else {
        const mm = monthOf(tok);
        if (cur === undefined || cur.month !== null || mm === null) return fail('unreadable_line', i);
        cur.month = mm;
      }
    }

    const cur = bookings[bookings.length - 1];
    if (amounts.length === 2) {
      // Betrag und Saldo; das Vorzeichen kommt aus der Saldoänderung.
      if (cur === undefined || cur.betrag !== null || cur.month === null) return fail('unreadable_line', i);
      const betrag = amounts[0]!;
      const next = amounts[1]!;
      const delta = next - saldo;
      if (Math.abs(delta) !== betrag) return fail('balance_mismatch', i);
      cur.betrag = betrag;
      cur.cents = delta;
      cur.line = i;
      saldo = next;
    }
    if (typText !== '' || descText !== '') {
      if (cur === undefined) return fail('unreadable_line', i);
      if (typText !== '') cur.typ.push(typText);
      if (descText !== '') cur.desc.push(descText);
    }
  }

  if (overview === null) return fail('truncated', null);

  // Abschluss, in dieser Reihenfolge.
  const last = bookings[bookings.length - 1];
  if (last !== undefined && (last.year === null || last.betrag === null)) return fail('truncated', null);
  let pageMark: RegExpExecArray | null = null;
  for (const line of lines) {
    const m = PAGE_OF.exec(line.text);
    if (m !== null) pageMark = m;
  }
  if (pageMark !== null && pageMark[1] !== pageMark[2]) return fail('truncated', null);
  if (saldo !== overview.closing) return fail('truncated', null);

  let income = 0;
  let expense = 0;
  for (const b of bookings) {
    if (b.cents === null) return fail('unreadable_line', null);
    if (b.cents > 0) income += b.cents;
    else expense -= b.cents;
  }
  if (income !== overview.income || expense !== overview.expense) return fail('balance_mismatch', null);

  const statementLines: StatementLine[] = bookings.map((b) => {
    if (b.day === null || b.month === null || b.year === null || b.cents === null) {
      return fail('unreadable_line', b.line >= 0 ? b.line : null);
    }
    const date = isoDate(b.day, b.month, b.year);
    if (date < range.from || date > range.to) return fail('unreadable_line', b.line);
    const operation = b.typ.join(' ');
    const first = [operation, b.desc[0]].filter((s) => s !== undefined && s !== '').join(' ');
    return {
      bookingDate: date,
      valueDate: date,
      cents: b.cents,
      counterparty: b.desc[0] ?? null,
      counterpartyIban: null,
      operation,
      purpose: b.desc.slice(1).join(' '),
      rawText: [first, ...b.desc.slice(1)].join('\n'),
    };
  });

  const account: StatementAccount = {
    iban,
    institution: 'Trade Republic',
    kind: 'broker_cash',
    name: overview.name,
    from: range.from,
    to: range.to,
    openingCents: overview.opening,
    closingCents: overview.closing,
    lines: statementLines,
  };
  return { parser: 'trade-republic', accounts: [account], omitted };
}

