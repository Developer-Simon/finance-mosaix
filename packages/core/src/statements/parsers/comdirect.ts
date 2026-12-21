import type { BankAccountKind } from '../../balances/bankAccounts.ts';
import { normalizeIban } from '../../balances/bankAccounts.ts';
import type { Line, TextItem } from '@mosaix/anonymize/types';
import {
  StatementRejectedError,
  type ParsedStatement,
  type RejectionReason,
  type StatementAccount,
  type StatementLine,
  type StatementParser,
} from '../types.ts';

// Toleranz in pt, mit der Items einer Spalte zugeordnet werden.
const TOL = 2;
const AMOUNT = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-?)$/;
const DATE_FULL = /^(\d{2})\.(\d{2})\.(\d{4}|\d{2})$/;
const DATE_IN = /(\d{2})\.(\d{2})\.(\d{4}|\d{2})/;
const IBAN_IN = /[A-Z]{2}\d{2}[0-9A-Z]{11,30}/;

type Cols = { vorgang: number; auftraggeber: number; buchungstext: number; ausgang: number };
type Overview = { name: string; kind: BankAccountKind | null; iban: string | null; cents: number; index: number };
type Draft = {
  bookingDate: string;
  valueDate: string | null;
  cents: number;
  counterparty: string | null;
  counterpartyIban: string | null;
  operation: string;
  purpose: string[];
  raw: string[];
};
type Section = {
  name: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
  closingIndex: number;
  rows: Draft[];
};

// Betragstext in Cent mit Vorzeichen; "12,40-" und "+125.000,00" sind gültig.
function parseAmount(text: string): number | null {
  const m = AMOUNT.exec(text.trim());
  if (m === null) return null;
  const [, lead = '', intPart = '', dec = '', trail = ''] = m;
  const abs = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
  const negative = lead === '-' || lead === '−' || trail === '-';
  return negative ? -abs : abs;
}

function isBlank(item: TextItem): boolean {
  return item.str.trim() === '';
}

function lastNonBlank(items: TextItem[]): number {
  for (let j = items.length - 1; j >= 0; j--) {
    if (!isBlank(items[j]!)) return j;
  }
  return -1;
}

// Erste Spalte: Text bis zum ersten Tab.
function firstColumn(line: Line): string {
  const tab = line.text.indexOf('\t');
  return (tab === -1 ? line.text : line.text.slice(0, tab)).trim();
}

// Text einer Spalte; zwischen Items mit Abstand steht ein Leerzeichen.
function textOf(items: TextItem[]): string {
  let out = '';
  let prev: TextItem | undefined;
  for (const it of items) {
    if (prev !== undefined && !isBlank(it) && it.x - (prev.x + prev.width) > 0.5) out += ' ';
    out += isBlank(it) ? ' ' : it.str;
    prev = it;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function iso(dd: string, mm: string, yy: string): string {
  return `${yy.length === 2 ? `20${yy}` : yy}-${mm}-${dd}`;
}

function dateIn(text: string): string | null {
  const m = DATE_IN.exec(text);
  return m === null ? null : iso(m[1]!, m[2]!, m[3]!);
}

function ibanOrNull(text: string): string | null {
  try {
    return normalizeIban(text.replace(/\s+/g, ''));
  } catch {
    return null;
  }
}

function colOf(item: TextItem, cols: Cols): 0 | 1 | 2 | 3 {
  if (item.x >= cols.buchungstext - TOL) return 3;
  if (item.x >= cols.auftraggeber - TOL) return 2;
  if (item.x >= cols.vorgang - TOL) return 1;
  return 0;
}

export const comdirect: StatementParser = {
  id: 'comdirect',
  detect: (lines) =>
    lines.some((l) => l.text.includes('comdirect')) && lines.some((l) => l.text.includes('Finanzreport')),
  parse,
};

function parse(lines: Line[]): ParsedStatement {
  // Zeilennummer innerhalb der Seite, 1-based.
  const where: number[] = [];
  let count = 0;
  let page = -1;
  for (const l of lines) {
    if (l.page !== page) {
      page = l.page;
      count = 0;
    }
    count++;
    where.push(count);
  }

  const fail = (reason: RejectionReason, i: number | null): never => {
    throw new StatementRejectedError({
      reason,
      page: i === null ? null : lines[i]!.page,
      line: i === null ? null : where[i]!,
    });
  };

  const amountOf = (line: Line): number | null => {
    const j = lastNonBlank(line.items);
    return j < 0 ? null : parseAmount(line.items[j]!.str);
  };

  const headerCols = (line: Line, i: number): Cols => {
    const x = (name: string): number => {
      const item = line.items.find((it) => it.str.trim() === name);
      if (item === undefined) return fail('unreadable_line', i);
      return item.x;
    };
    return {
      vorgang: x('Vorgang'),
      auftraggeber: x('Auftraggeber/Empfänger'),
      buchungstext: x('Buchungstext'),
      ausgang: x('Ausgang'),
    };
  };

  // Zerlegt eine Buchungszeile in Spalten und liest den Betrag am rechten Rand.
  const analyze = (line: Line, cols: Cols) => {
    const items = line.items;
    const j = lastNonBlank(items);
    let amount: number | null = null;
    let amountBad = false;
    let skip = -1;
    if (j >= 0) {
      const it = items[j]!;
      if (it.x + it.width >= cols.ausgang) {
        const cents = parseAmount(it.str);
        if (cents !== null) {
          amount = cents;
          skip = j;
        } else if (/\d/.test(it.str)) {
          amountBad = true;
        }
      }
    }
    const buckets: TextItem[][] = [[], [], [], []];
    items.forEach((it, k) => {
      if (k === skip || isBlank(it)) return;
      buckets[colOf(it, cols)]!.push(it);
    });
    const [c0, c1, c2, c3] = buckets.map(textOf);
    const raw = [c1, c2, c3].filter((s) => s !== '').join(' ');
    return { c0: c0!, c1: c1!, c2: c2!, c3: c3!, amount, amountBad, raw };
  };

  const overview: Overview[] = [];
  const sections: Section[] = [];
  let inOverview = false;
  let cols: Cols | null = null;
  let headerIndex = -1;
  let open: { name: string; from: string; opening: number; rows: Draft[] } | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const first = firstColumn(line);

    if (first === 'Kontoübersicht') {
      inOverview = true;
      continue;
    }
    if (inOverview) {
      if (first.startsWith('Gesamtsaldo')) {
        inOverview = false;
        continue;
      }
      if (first.startsWith('Ihre aktuellen Salden')) continue;
      const j = lastNonBlank(line.items);
      const cents = j < 0 ? null : parseAmount(line.items[j]!.str);
      if (cents === null) continue;
      const kind: BankAccountKind | null = first.startsWith('Girokonto')
        ? 'giro'
        : first.startsWith('Tagesgeld')
          ? 'savings'
          : null;
      const joined = line.items.filter((_, k) => k !== j).map((it) => it.str).join('').replace(/\s+/g, '');
      const found = IBAN_IN.exec(joined);
      const iban = found === null ? null : ibanOrNull(found[0]);
      if (kind !== null && iban === null) fail('unreadable_line', i);
      overview.push({ name: first, kind, iban, cents, index: overview.length });
      continue;
    }

    if (first.startsWith('Buchungstag')) {
      cols = headerCols(line, i);
      headerIndex = i;
      continue;
    }
    if (first.startsWith('Valuta') || first.startsWith('Finanzreport') || first.startsWith('Kundennummer')) continue;
    // Fußzeile am Seitenende ("comdirect – eine Marke der Commerzbank AG … USt-ID", darunter die Anschrift): keine Buchung.
    if (first.startsWith('comdirect')) continue;

    // Abschnitt beginnt zwei bis drei Zeilen nach der Kopfzeile, die Zeile darüber ist der Kontoname.
    if (open === undefined && first.startsWith('Alter Saldo') && headerIndex >= 0 && i - headerIndex <= 3) {
      const above = lines[headerIndex - 1];
      if (above === undefined) return fail('unreadable_line', i);
      const opening = amountOf(line);
      const from = dateIn(line.text);
      if (opening === null || from === null) return fail('unreadable_line', i);
      open = { name: firstColumn(above), from, opening, rows: [] };
      headerIndex = -1;
      continue;
    }

    if (open === undefined) continue;

    if (first.startsWith('Neuer Saldo')) {
      const closing = amountOf(line);
      const to = dateIn(line.text);
      if (closing === null || to === null) return fail('unreadable_line', i);
      sections.push({ ...open, to, closing, closingIndex: i });
      open = undefined;
      continue;
    }

    if (cols === null) return fail('unreadable_line', i);
    const row = analyze(line, cols);
    if (row.amountBad) return fail('unreadable_line', i);
    const last = open.rows[open.rows.length - 1];

    if (row.amount !== null) {
      const dateCell = DATE_FULL.exec(row.c0);
      if (dateCell === null) return fail('unreadable_line', i);
      open.rows.push({
        bookingDate: iso(dateCell[1]!, dateCell[2]!, dateCell[3]!),
        valueDate: null,
        cents: row.amount,
        counterparty: row.c2 === '' ? null : row.c2,
        counterpartyIban: null,
        operation: row.c1,
        purpose: row.c3 === '' ? [] : [row.c3],
        raw: [row.raw],
      });
      continue;
    }

    if (row.c0 === '') {
      // Fortsetzung der letzten Buchung.
      if (last === undefined) return fail('unreadable_line', i);
      if (row.c3 !== '') last.purpose.push(row.c3);
      last.raw.push(row.raw);
      continue;
    }

    const dateCell = DATE_FULL.exec(row.c0);
    if (dateCell !== null) {
      // Zweite Zeile einer Buchung: Valuta und Gegenkonto.
      if (last === undefined || last.valueDate !== null) return fail('unreadable_line', i);
      last.valueDate = iso(dateCell[1]!, dateCell[2]!, dateCell[3]!);
      last.counterpartyIban = ibanOrNull(row.c2);
      if (row.c3 !== '') last.purpose.push(row.c3);
      last.raw.push(row.raw);
    }
    // Andere erste Spalte ohne Betrag: keine Buchung.
  }

  if (open !== undefined) return fail('truncated', null);
  if (inOverview) return fail('truncated', null);

  const omitted: string[] = [];
  const addOmitted = (name: string): void => {
    if (!omitted.includes(name)) omitted.push(name);
  };
  for (const o of overview) {
    if (o.kind === null) addOmitted(o.name);
  }

  const used = new Set<number>();
  const accountOf = new Map<number, StatementAccount>();
  for (const s of sections) {
    const o = overview.find((x) => !used.has(x.index) && x.kind !== null && x.name === s.name);
    if (o === undefined) {
      addOmitted(s.name);
      continue;
    }
    used.add(o.index);
    if (o.cents !== s.closing) return fail('balance_mismatch', s.closingIndex);
    accountOf.set(o.index, {
      iban: o.iban!,
      institution: 'comdirect',
      kind: o.kind!,
      name: o.name,
      from: s.from,
      to: s.to,
      openingCents: s.opening,
      closingCents: s.closing,
      lines: s.rows.map(
        (d): StatementLine => ({
          bookingDate: d.bookingDate,
          valueDate: d.valueDate ?? d.bookingDate,
          cents: d.cents,
          counterparty: d.counterparty,
          counterpartyIban: d.counterpartyIban,
          operation: d.operation,
          purpose: d.purpose.join(' '),
          rawText: d.raw.join('\n'),
        }),
      ),
    });
  }

  const accounts: StatementAccount[] = [];
  for (const o of overview) {
    if (o.kind === null) continue;
    const account = accountOf.get(o.index);
    if (account === undefined) return fail('truncated', null);
    accounts.push(account);
  }

  return { parser: 'comdirect', accounts, omitted };
}
