import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { DepositTarget } from '../api/imports';

type Create = Extract<DepositTarget, { create: unknown }>['create'];
export type DepositTerms = NonNullable<Create['terms']>;

/** Eingaben der Vertragsfelder; fehlende Werte nehmen die Vorgaben aus dem Excel-Block. */
export interface TermsDraft { rate: string; maturity: string; start?: string; principal?: string; mode?: DepositTerms['mode'] }
export interface TermsDefaults { cents: number; start: string }

export const EMPTY_DRAFT: TermsDraft = { rate: '', maturity: '' };

export const principalText = (draft: TermsDraft, defaults: TermsDefaults): string => draft.principal ?? formatCents(defaults.cents);
export const startText = (draft: TermsDraft, defaults: TermsDefaults): string => draft.start ?? defaults.start;

/** Tausendstel Prozent aus „2,8“ oder „2.875 %“; null bei ungültiger Eingabe. */
function rateMilliOf(input: string): number | null {
  const match = /^(\d{1,3}(?:[.,]\d{1,3})?)\s*%?$/.exec(input.trim());
  if (!match) return null;
  const milli = Math.round(Number(match[1]!.replace(',', '.')) * 1000);
  return milli <= 100_000 ? milli : null;
}

function centsOf(input: string): number | null {
  try {
    const { cents } = parseAmountInput(input);
    return cents > 0 ? cents : null;
  } catch {
    return null;
  }
}

const monthsBetween = (start: string, end: string): number =>
  (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7));

/** Fälligkeit nach ganzen Monaten; gibt es den Tag nicht, gilt der letzte Tag des Monats. */
export function maturityAfter(start: string, months: number): string {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  last.setUTCDate(Math.min(d, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** null: keine Angaben (Festgeld ohne Vertrag). 'invalid': angefangen, aber unvollständig oder falsch. */
export function termsOf(draft: TermsDraft | undefined, defaults: TermsDefaults): DepositTerms | null | 'invalid' {
  if (!draft || (draft.rate.trim() === '' && draft.maturity === '')) return null;
  const rateMilli = rateMilliOf(draft.rate);
  const start = startText(draft, defaults);
  const principalCents = centsOf(principalText(draft, defaults));
  if (rateMilli === null || principalCents === null || start === '' || draft.maturity === '') return 'invalid';
  const months = monthsBetween(start, draft.maturity);
  if (months < 1 || months > 360) return 'invalid';
  return { principalCents, rateMilli, start, months, mode: draft.mode ?? 'end' };
}
