import { addMonths } from '../../deposits/calc.ts';
import type { Line, TextItem } from '@mosaix/anonymize/types';
import type { DepositConfirmation } from '../types.ts';
import { failer, parseAmount, textOf, type Fail } from './text.ts';

// Beschriftungen beginnen links von dieser x-Position, Werte ab hier.
const LABEL_X = 230;
// Werte gehören zur Beschriftung, wenn ihre Höhe zwischen y - 12 und y + 2 liegt.
const VALUE_BELOW = 12;
const VALUE_ABOVE = 2;
// Bankname in der Fußzeile liegt unterhalb von dieser y-Position.
const FOOTER_Y = 100;
// Fälligkeit darf so viele Tage nach Laufzeitende liegen.
const MATURITY_SLACK_DAYS = 7;
const DAY_MS = 86_400_000;

const CONTRACT_REF = /\bFDA(?:_\d+)+\b/g;
const RATE = /^(\d{1,2})(?:[.,](\d{1,3}))?\s*%$/;
const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

function leftText(line: Line): string {
  return textOf(line.items.filter((it) => it.x < LABEL_X));
}

function rightItemsOf(lines: Line[], page: number, y: number): TextItem[] {
  return lines
    .filter((l) => l.page === page)
    .flatMap((l) => l.items)
    .filter((it) => it.x >= LABEL_X && it.y >= y - VALUE_BELOW && it.y <= y + VALUE_ABOVE)
    .sort((a, b) => a.x - b.x);
}

// Höhe der Beschriftung: die erste nicht leere Zeile dieser Zeile.
function labelY(line: Line): number {
  return line.items.find((it) => it.str.trim() !== '')!.y;
}

// Kalenderdatum aus TT.MM.JJJJ als YYYY-MM-DD, null bei ungültigem Datum.
function isoOf(text: string): string | null {
  const m = DATE.exec(text);
  if (m === null) return null;
  const [, dd = '', mm = '', yyyy = ''] = m;
  const iso = `${yyyy}-${mm}-${dd}`;
  const probe = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)));
  return probe.toISOString().slice(0, 10) === iso ? iso : null;
}

// Zinssatz "3.1 %" oder "2,75 %" in Tausendstel Prozent.
function rateOf(text: string): number | null {
  const m = RATE.exec(text);
  if (m === null) return null;
  const [, whole = '', frac = ''] = m;
  return Number(whole) * 1000 + Number(frac.padEnd(3, '0'));
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function detect(lines: Line[]): boolean {
  const page1 = lines.filter((l) => l.page === 1).map((l) => textOf(l.items));
  return (
    page1.includes('Einlagebestätigung') &&
    page1.includes('Deposit Confirmation') &&
    page1.some((t) => t.startsWith('IBAN Raisin-Konto'))
  );
}

function parse(lines: Line[]): DepositConfirmation {
  const fail: Fail = failer(lines);

  // Erster Treffer je Beschriftung; fehlt eine, ist die Bestätigung abgeschnitten.
  const find = (label: (t: string) => boolean): number => lines.findIndex((l) => l.page === 1 && label(leftText(l)));
  const labels = {
    amount: find((t) => t === 'Einlagebetrag in EUR'),
    term: find((t) => t === 'Laufzeit der Einlage (in Monaten)'),
    rate: find((t) => t.endsWith('Zinssatz')),
    start: find((t) => t === 'Startdatum der Einlage'),
    maturity: find((t) => t === 'Fälligkeitsdatum der Einlage'),
  };
  if (Object.values(labels).some((i) => i < 0)) return fail('truncated', null);

  // Wert zu einer Beschriftung; leer oder ungültig ist die Zeile der Beschriftung unlesbar.
  const valueOf = (index: number): string => {
    const line = lines[index]!;
    return textOf(rightItemsOf(lines, line.page, labelY(line)));
  };

  const amountIdx = labels.amount;
  const principalCents = parseAmount(valueOf(amountIdx));
  if (principalCents === null || principalCents <= 0) return fail('unreadable_line', amountIdx);

  const termIdx = labels.term;
  const termText = valueOf(termIdx);
  const months = /^\d{1,3}$/.test(termText) ? Number(termText) : 0;
  if (months < 1 || months > 360) return fail('unreadable_line', termIdx);

  const rateIdx = labels.rate;
  const rateMilli = rateOf(valueOf(rateIdx));
  if (rateMilli === null) return fail('unreadable_line', rateIdx);

  const startIdx = labels.start;
  const start = isoOf(valueOf(startIdx));
  if (start === null) return fail('unreadable_line', startIdx);

  const maturityIdx = labels.maturity;
  const maturityText = valueOf(maturityIdx);
  const maturity = isoOf(maturityText);
  if (maturity === null) return fail('unreadable_line', maturityIdx);

  // Die Fälligkeit muss zur Laufzeit passen, sonst passt der Vertrag nicht zu seinen Angaben.
  const days = daysBetween(addMonths(start, months), maturity);
  if (days < 0 || days > MATURITY_SLACK_DAYS) return fail('term_mismatch', maturityIdx);

  // Kennung: genau eine, die im Dokument steht.
  const refs = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.page !== 1) continue;
    for (const m of textOf(line.items).matchAll(CONTRACT_REF)) {
      if (refs.has(m[0])) continue;
      if (refs.size > 0) return fail('unreadable_line', i);
      refs.add(m[0]);
    }
  }
  if (refs.size === 0) return fail('truncated', null);
  const contractRef = [...refs][0]!;

  // Bank: linke Spalte der ersten nicht leeren Zeile nach „Deposit Confirmation“, dazu in der Fußzeile.
  const dcIdx = lines.findIndex((l) => l.page === 1 && textOf(l.items) === 'Deposit Confirmation');
  const bankIdx = lines.findIndex((l, i) => i > dcIdx && l.page === 1 && leftText(l) !== '');
  const bank = bankIdx < 0 ? '' : leftText(lines[bankIdx]!);
  const inFooter = lines.some((l) => l.items.some((it) => it.y < FOOTER_Y) && textOf(l.items).includes(bank));
  if (bank === '' || !inFooter) return fail('unreadable_line', bankIdx < 0 ? null : bankIdx);

  return { bank, contractRef, principalCents, rateMilli, months, start, maturity };
}

export const raisin = { detect, parse };
