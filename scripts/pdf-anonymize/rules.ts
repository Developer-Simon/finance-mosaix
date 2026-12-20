export type Secrets = { factor: number; yearShift: number; key: string };

// Betrag: optionales Vorzeichen (+, -, −), Tausenderpunkte optional, Komma, genau zwei Nachkommastellen,
// optional ein "-" direkt dahinter (Kontoauszug-Schreibweise).
export const AMOUNT_RE = /(?<![\d])([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-?)/g;
// Datum dd.mm.yyyy oder dd.mm.yy
export const DATE_RE = /(?<!\d)(\d{2})\.(\d{2})\.(\d{4}|\d{2})(?!\d)/g;
// Alleinstehende Jahreszahl 1990–2099 (z. B. "Dezember 2025")
export const YEAR_RE = /(?<!\d)(199\d|20\d{2})(?!\d)/g;

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function scaleAmounts(text: string, factor: number): string {
  return text.replace(AMOUNT_RE, (_m, sign: string, intPart: string, dec: string, trail: string) => {
    const origCents = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
    const resultCents = Math.round(origCents * factor);
    const hadDots = intPart.includes('.');
    const useDots = hadDots || (origCents < 100_000 && resultCents >= 100_000);
    const whole = String(Math.floor(resultCents / 100));
    const formatted = `${useDots ? groupThousands(whole) : whole},${String(resultCents % 100).padStart(2, '0')}`;
    return `${sign}${formatted}${trail}`;
  });
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function shiftDateMatch(m: RegExpMatchArray, years: number): string {
  const [, dd = '', mm = '', yearStr = ''] = m;
  const twoDigit = yearStr.length === 2;
  const origYear = twoDigit ? 2000 + Number(yearStr) : Number(yearStr);
  const targetYear = origYear - years;
  let day = dd;
  if (dd === '29' && mm === '02' && !isLeap(targetYear)) day = '28';
  const shiftedYear = twoDigit ? String(((targetYear % 100) + 100) % 100).padStart(2, '0') : String(targetYear);
  return `${day}.${mm}.${shiftedYear}`;
}

function shiftYearsIn(segment: string, years: number): string {
  return segment.replace(YEAR_RE, (y) => String(Number(y) - years));
}

export function shiftDates(text: string, years: number): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(DATE_RE)) {
    const idx = m.index ?? 0;
    out += shiftYearsIn(text.slice(last, idx), years);
    out += shiftDateMatch(m, years);
    last = idx + m[0].length;
  }
  return out + shiftYearsIn(text.slice(last), years);
}
