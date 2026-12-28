import { getLocale } from '../i18n';

/** Höchster Zinssatz in Tausendstel Prozent (100 %). */
const MAX_RATE_MILLI = 100_000;

/** Zinssatz aus Text wie „2,75“, „2.75“ oder „2,75 %“ in Tausendstel Prozent. Null, wenn ungültig. */
export function parseRateMilli(text: string): number | null {
  const clean = text.trim().replace(/\s*%$/, '').trim();
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(clean);
  if (!match) return null;
  const milli = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return milli <= MAX_RATE_MILLI ? milli : null;
}

/** Zinssatz ohne Prozentzeichen, zwei bis drei Nachkommastellen, in der aktiven Sprache. */
export function formatRateInput(rateMilli: number): string {
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-US';
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(rateMilli / 1000);
}

/** Zinssatz mit Prozentzeichen, z. B. „2,75 %“ oder „2.75 %“. */
export function formatRate(rateMilli: number): string {
  return `${formatRateInput(rateMilli)} %`;
}

/** Datum „YYYY-MM-DD“ als „16.12.2026“ (Deutsch) oder „12/16/2026“ (Englisch). */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-');
  return getLocale() === 'de' ? `${day}.${month}.${year}` : `${month}/${day}/${year}`;
}

/** Tag und Monat ohne Jahr, für Listen innerhalb eines Jahres. */
export function formatDayMonth(date: string): string {
  const [, month, day] = date.split('-');
  return getLocale() === 'de' ? `${day}.${month}.` : `${month}/${day}`;
}

/** „2026-06“ als „Juni 2026“ (Deutsch) bzw. „June 2026“ (Englisch). */
export function monthLabel(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, index - 1, 1)));
}
