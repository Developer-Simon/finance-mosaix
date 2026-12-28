import { getLocale } from '../i18n';

/** Stückzahlen liegen in Hundertmillionsteln vor. */
const UNITS = 100_000_000;
/** Kurse liegen in Millionstel Euro vor. */
const MICRO = 1_000_000;

/** Stückzahl im Format der gewählten Sprache, bis zu acht Nachkommastellen ohne Endnullen. */
export function formatQuantity(units: number): string {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 8 }).format(units / UNITS);
}

/** Kurs im Format der gewählten Sprache, zwei bis sechs Nachkommastellen. */
export function formatPrice(micro: number | null): string {
  if (micro === null) return '';
  return new Intl.NumberFormat(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micro / MICRO);
}

/**
 * Zahl für ein Eingabefeld: `value` ist um `digits` Stellen hochskaliert. Immer mit Komma, ohne Tausenderpunkt,
 * ohne überflüssige Nullen. Ganzzahlige Arithmetik, damit keine Rundungsfehler entstehen.
 */
export function inputDecimal(value: number, digits: number): string {
  const scale = 10 ** digits;
  const abs = Math.abs(Math.round(value));
  const whole = Math.floor(abs / scale);
  const fraction = String(abs % scale).padStart(digits, '0').replace(/0+$/, '');
  const sign = value < 0 ? '-' : '';
  return `${sign}${whole}${fraction ? `,${fraction}` : ''}`;
}
