import { formatCents } from '@mosaix/core/money';
import { getLocale } from '../i18n';

const MINUS = '\u2212';
const NO_VALUE = '–';

/** -123456 → "-1.234,56 €" */
export const formatEuro = (cents: number): string => `${formatCents(cents)} €`;

/** 8000000 → "80.000 €" (auf ganze Euro gerundet) */
export const formatEuroWhole = (cents: number): string => {
  const euros = Math.round(Math.abs(cents) / 100);
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cents < 0 ? '-' : ''}${grouped} €`;
};

/** 85300 → "+853,00 €", -1820 → "−18,20 €", 0 → "0,00 €" */
export const formatEuroSigned = (cents: number): string => {
  if (cents > 0) return `+${formatEuro(cents)}`;
  if (cents < 0) return `${MINUS}${formatEuro(-cents)}`;
  return formatEuro(0);
};

/** 0.369 → "36,9 %" (Komma in de, Punkt in en) */
export const formatPercent = (fraction: number): string => {
  const separator = getLocale() === 'de' ? ',' : '.';
  return `${(fraction * 100).toFixed(1).replace('.', separator)} %`;
};

/** 0.02122 → "+2,1 %", -0.03 → "−3,0 %", 0 → "±0,0 %", null → "–" */
export const formatChange = (fraction: number | null): string => {
  if (fraction === null) return NO_VALUE;
  if (fraction === 0) return `±${formatPercent(0)}`;
  return fraction > 0 ? `+${formatPercent(fraction)}` : `${MINUS}${formatPercent(-fraction)}`;
};

/** "2026-06" → "Jun" (Monatsname der aktiven Sprache, über Intl) */
export const formatMonthShort = (month: string): string => {
  const [year, monthIndex] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(year, monthIndex - 1, 1));
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
};
