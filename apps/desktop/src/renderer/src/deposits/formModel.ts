import type { Deposit, DepositRole, DepositTerms, InterestMode } from '@mosaix/core';
import { addDays, creditsOf, maturityOf, paymentsOf } from '@mosaix/core/deposits';
import { MAX_ABS_CENTS, formatCents, parseAmountInput } from '@mosaix/core/money';
import { formatRateInput, parseRateMilli } from './format';

/** Eingaben des Festgeld-Formulars, wie getippt. */
export interface DepositForm {
  name: string;
  /** Sparplan mit regelmäßiger Rate; ohne Angabe ein Festgeld. */
  kind?: 'fixed' | 'plan';
  /** Rate des Sparplans und ihr Abstand in Monaten. */
  saving?: string;
  every?: '1' | '3' | '12';
  /** Anlagebetrag, beim Sparplan das Startkapital. */
  amount: string;
  rate: string;
  start: string;
  months: string;
  mode: InterestMode;
}

const MAX_MONTHS = 360;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Formular für ein neues Festgeld: Beginn heute, 12 Monate, Zinsen am Ende. */
export function emptyForm(today: string): DepositForm {
  return { name: '', amount: '', rate: '', start: today, months: '12', mode: 'end' };
}

/** Formular aus einem bestehenden Festgeld. Ohne Vertragsdaten bleiben die Felder leer. */
export function formOf(deposit: Deposit): DepositForm {
  const { terms } = deposit;
  if (terms === null) return { name: deposit.name, amount: '', rate: '', start: '', months: '', mode: 'end' };
  const plan = terms.saving;
  return {
    name: deposit.name,
    ...(plan ? { kind: 'plan' as const, saving: formatCents(plan.cents), every: String(plan.everyMonths) as '1' | '3' | '12' } : {}),
    amount: plan && terms.principalCents === 0 ? '' : formatCents(terms.principalCents),
    rate: formatRateInput(terms.rateMilli),
    start: terms.start,
    months: terms.months === 0 ? '' : String(terms.months),
    mode: terms.mode,
  };
}

/**
 * Die Art wechseln: die vorausgefüllten 12 Monate gelten nur fürs Festgeld; ein Sparplan läuft ohne Angabe ohne Ende.
 * Wer auf Festgeld zurückwechselt, bekommt wieder 12 Monate, wenn die Laufzeit leer ist.
 */
export function withKind(form: DepositForm, kind: 'fixed' | 'plan'): DepositForm {
  const months = kind === 'plan' && form.months === '12' ? '' : kind === 'fixed' && form.months === '' ? '12' : form.months;
  return { ...form, kind, months };
}

/** Ein gültiges Datum im Format YYYY-MM-DD. */
function isDate(text: string): boolean {
  if (!DATE_PATTERN.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

/** Betrag aus der Eingabe in Cent, null wenn ungültig oder kleiner als 1 Cent. */
function centsOf(text: string): number | null {
  try {
    const { cents } = parseAmountInput(text);
    return cents >= 1 && cents <= MAX_ABS_CENTS ? cents : null;
  } catch {
    return null;
  }
}

/** Monate aus der Eingabe, null wenn keine ganze Zahl von 1 bis 360. */
function monthsOf(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const months = Number(text);
  return months >= 1 && months <= MAX_MONTHS ? months : null;
}

/**
 * Prüft das Formular. Null, wenn der Name fehlt oder die Vertragsdaten unvollständig oder ungültig sind.
 * Sind alle Vertragsfelder leer, ist das nur mit allowNoTerms gültig (ohne Vertragsdaten).
 */
export function parseForm(form: DepositForm, allowNoTerms: boolean): { name: string; terms: DepositTerms | null } | null {
  const name = form.name.trim();
  if (name === '') return null;

  const plan = form.kind === 'plan';
  const contract = [form.amount, form.rate, form.start, form.months, plan ? form.saving ?? '' : ''];
  if (contract.every((field) => field.trim() === '')) return allowNoTerms ? { name, terms: null } : null;

  // Beim Sparplan dürfen Startkapital (0) und Laufzeit (ohne Ende) leer sein.
  const principalCents = plan && form.amount.trim() === '' ? 0 : centsOf(form.amount);
  const rateMilli = parseRateMilli(form.rate);
  const start = form.start.trim();
  const months = plan && form.months.trim() === '' ? 0 : monthsOf(form.months.trim());
  if (principalCents === null || rateMilli === null || !isDate(start) || months === null) return null;
  if (!plan) return { name, terms: { principalCents, rateMilli, start, months, mode: form.mode } };

  const cents = centsOf(form.saving ?? '');
  if (cents === null) return null;
  const saving = { cents, everyMonths: Number(form.every ?? '1') as 1 | 3 | 12 };
  return { name, terms: { principalCents, rateMilli, start, months, mode: 'compound', saving } };
}

/**
 * Vorschau: Fälligkeit, Einzahlungen, Zinsen insgesamt und Endbetrag. Bei Auszahlung bleibt der Anlagebetrag.
 * Ein Sparplan ohne Ende hat keine Summen.
 */
export function preview(terms: DepositTerms): { maturity: string | null; paidCents: number | null; interestCents: number | null; finalCents: number | null } {
  const maturity = maturityOf(terms);
  if (maturity === null) return { maturity, paidCents: null, interestCents: null, finalCents: null };
  const sum = (entries: { cents: number }[]) => entries.reduce((total, entry) => total + entry.cents, 0);
  const paidCents = terms.saving ? sum(paymentsOf(terms)) : null;
  const interestCents = sum(creditsOf(terms));
  const finalCents = terms.principalCents + (paidCents ?? 0) + (terms.mode === 'payout' ? 0 : interestCents);
  return { maturity, paidCents, interestCents, finalCents };
}

/** Der erste freie Name: „Name“, sonst „Name 2“, „Name 3“ und so weiter. Vergleich ohne Groß- und Kleinschreibung. */
export function nextName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  const trimmed = name.trim();
  if (!used.has(trimmed.toLowerCase())) return trimmed;
  const base = trimmed.replace(/ \d+$/, '');
  let n = 2;
  while (used.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

/**
 * Vorausgewählte Rolle einer Buchung im Dialog „Buchung verknüpfen“.
 * Abgang ist „open“. Zugang ist „interest“ bei Auszahlung mitten in der Laufzeit, sonst „repayment“.
 */
export function defaultRole(cents: number, date: string, terms: DepositTerms | null): DepositRole {
  if (cents < 0) return 'open';
  if (terms === null || terms.mode !== 'payout') return 'repayment';
  return date >= addDays(maturityOf(terms)!, -5) ? 'repayment' : 'interest';
}
