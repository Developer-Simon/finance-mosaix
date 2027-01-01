import { UNITS_PER_SHARE } from '../../portfolio/types.ts';

// Zahlen- und Datumswerte aus Belegen. Zahlen werden als ganzzahlige Werte mit der angegebenen
// Anzahl Nachkommastellen zurückgegeben (z. B. '0,2468' mit 8 → 24_680_000).

export type Style = 'comma' | 'point';

// Gerüst einer gedruckten Zahl: optionales Vorzeichen, Tausendergruppen je Stil, optionaler Dezimalteil,
// optionale Einheit am Ende (Stk., EUR, USD, €, %).
const UNIT = '(?:\\s*(?:Stk\\.?|EUR|USD|€|%))?';
const PATTERNS: Record<Style, RegExp> = {
  comma: new RegExp(`^([+\\-−]?)(\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,(\\d+))?${UNIT}$`),
  point: new RegExp(`^([+\\-−]?)(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?${UNIT}$`),
};

// Zerlegt den Text in Vorzeichen, Ganzteil (ohne Tausender) und Nachkommastellen; null bei ungültigem Text.
function split(text: string, style: Style): { negative: boolean; whole: string; fraction: string } | null {
  const m = PATTERNS[style].exec(text.trim());
  if (m === null) return null;
  const [, sign = '', intPart = '', fraction = ''] = m;
  const separator = style === 'comma' ? /\./g : /,/g;
  return { negative: sign === '-' || sign === '−', whole: intPart.replace(separator, ''), fraction };
}

// Wert als ganze Zahl mit `digits` Nachkommastellen; überzählige Stellen werden kaufmännisch gerundet.
export function decimalOf(text: string, digits: number, style: Style): number | null {
  const parts = split(text, style);
  if (parts === null) return null;
  const padded = parts.fraction.padEnd(digits + 1, '0');
  let scaled = BigInt(parts.whole + padded.slice(0, digits));
  if (padded.charAt(digits) >= '5') scaled += 1n;
  const value = Number(parts.negative ? -scaled : scaled);
  return value;
}

// Anzahl gedruckter Nachkommastellen; 0 ohne Dezimalteil oder bei ungültigem Text.
export function digitsOf(text: string, style: Style): number {
  return split(text, style)?.fraction.length ?? 0;
}

// Datum als YYYY-MM-DD aus 'TT.MM.JJJJ' oder 'JJJJ-MM-TT'; null bei ungültigem Datum.
export function dayOf(text: string): string | null {
  const t = text.trim();
  const german = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const m = german !== null ? [german[3], german[2], german[1]] : iso !== null ? [iso[1], iso[2], iso[3]] : null;
  if (m === null) return null;
  const [yy = '', mm = '', dd = ''] = m;
  const date = new Date(Date.UTC(Number(yy), Number(mm) - 1, Number(dd)));
  if (date.getUTCFullYear() !== Number(yy) || date.getUTCMonth() !== Number(mm) - 1 || date.getUTCDate() !== Number(dd)) return null;
  return `${yy}-${mm}-${dd}`;
}

// Prüft Stück × Kurs gegen den Betrag in Cent. quantity ist die Stückzahl in 1/UNITS_PER_SHARE Stück,
// priceMicro der Kurs in Mikro (10^-6 Euro). quantityDigits und priceDigits sind die gedruckten
// Nachkommastellen und bestimmen die Toleranz: höchstens halbe letzte Kursstelle × Stück
// + halbe letzte Stückstelle × Kurs + 0,5 Cent.
export function assertPrice(check: { quantity: number; quantityDigits: number; priceMicro: number; priceDigits: number; cents: number }): boolean {
  const shares = check.quantity / UNITS_PER_SHARE;
  const price = check.priceMicro / 1_000_000;
  const exact = shares * price;
  const tolerance =
    shares * 0.5 * 10 ** -check.priceDigits + price * 0.5 * 10 ** -check.quantityDigits + 0.005;
  return Math.abs(exact - check.cents / 100) <= tolerance + 1e-9;
}
