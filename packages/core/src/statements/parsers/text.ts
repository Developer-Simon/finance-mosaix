import { normalizeIban } from '../../balances/bankAccounts.ts';
import type { Line, TextItem } from '@mosaix/anonymize/types';
import { StatementRejectedError, type RejectionReason } from '../types.ts';

// Betrag mit optionalem Vorzeichen, Tausenderpunkten und optionaler Endung " €" oder " EUR".
const AMOUNT = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-?)(?:\s*(?:€|EUR))?$/;
// Beträge mit Währung im Fließtext, auch direkt nach Buchstaben (z. B. "Verrechnungskonto78.300,09 €").
const AMOUNT_IN = /(?<![\d.,])([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?=\s*(?:€|EUR))/g;
const IBAN_IN = /[A-Z]{2}\d{2}[0-9A-Z]{11,30}/g;

export type Fail = (reason: RejectionReason, i: number | null) => never;

// Betragstext in Cent mit Vorzeichen; "12,40-", "+125.000,00" und "64,30 €" sind gültig.
export function parseAmount(text: string): number | null {
  const m = AMOUNT.exec(text.trim());
  if (m === null) return null;
  const [, lead = '', intPart = '', dec = '', trail = ''] = m;
  const abs = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
  const negative = lead === '-' || lead === '−' || trail === '-';
  return negative ? -abs : abs;
}

// Alle Beträge mit Währung in Reihenfolge des Auftretens, in Cent.
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(AMOUNT_IN)) {
    const [, lead = '', intPart = '', dec = ''] = m;
    const abs = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
    out.push(lead === '-' || lead === '−' ? -abs : abs);
  }
  return out;
}

export function isBlank(item: TextItem): boolean {
  return item.str.trim() === '';
}

// Text einer Spalte; zwischen Items mit Abstand steht ein Leerzeichen.
export function textOf(items: TextItem[]): string {
  let out = '';
  let prev: TextItem | undefined;
  for (const it of items) {
    if (prev !== undefined && !isBlank(it) && it.x - (prev.x + prev.width) > 0.5) out += ' ';
    out += isBlank(it) ? ' ' : it.str;
    prev = it;
  }
  return out.replace(/\s+/g, ' ').trim();
}

// Datum aus Tag, Monat und Jahr (zwei- oder vierstellig) als YYYY-MM-DD.
export function isoDate(dd: string, mm: string, yy: string): string {
  return `${yy.length === 2 ? `20${yy}` : yy}-${mm}-${dd}`;
}

export function ibanOrNull(text: string): string | null {
  try {
    return normalizeIban(text.replace(/\s+/g, ''));
  } catch {
    return null;
  }
}

// Erste gültige IBAN der Zeile, auch wenn sie in Vierergruppen gedruckt ist.
export function ibanIn(line: Line): string | null {
  const joined = line.text.replace(/\s+/g, '');
  for (const m of joined.matchAll(IBAN_IN)) {
    const iban = ibanOrNull(m[0]);
    if (iban !== null) return iban;
  }
  return null;
}

// Ablehnung mit Grund, Seite und Zeile (1-based je Seite); i ist der Index in lines, null ohne Zeile.
export function failer(lines: Line[]): Fail {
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
  return (reason, i) => {
    throw new StatementRejectedError({
      reason,
      page: i === null ? null : lines[i]!.page,
      line: i === null ? null : where[i]!,
    });
  };
}
