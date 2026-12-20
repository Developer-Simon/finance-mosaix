import { createHmac } from 'node:crypto';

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

export type Replacement = { kind: 'iban' | 'email' | 'digits' | 'code' | 'word'; original: string; replacement: string };
export type Context = { secrets: Secrets; allow: Set<string>; log: Map<string, Replacement> };

// Stub: die Gesamt-Ersetzung folgt in Task 2b.
export function anonymizeText(text: string, _ctx: Context): string {
  return text;
}

// Buchstaben werden zu Zahlen (A=10 … Z=35), dann mod 97.
function toDigits(s: string): string {
  return s.toUpperCase().replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
}

function mod97(digits: string): number {
  let r = 0;
  for (const ch of digits) r = (r * 10 + Number(ch)) % 97;
  return r;
}

export function ibanIsValid(iban: string): boolean {
  const compact = iban.replace(/\s+/g, '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/i.test(compact)) return false;
  return mod97(toDigits(compact.slice(4) + compact.slice(0, 4))) === 1;
}

function hmacBytes(key: string, input: string, count: number): number[] {
  const out: number[] = [];
  for (let c = 0; out.length < count; c++) {
    out.push(...Array.from(createHmac('sha256', key).update(`${input}|${c}`).digest()));
  }
  return out;
}

export function fakeIban(iban: string, ctx: Context): string {
  const compact = iban.replace(/\s+/g, '').toUpperCase();
  const country = compact.slice(0, 2);
  const bban = compact.slice(4);
  const keep = bban.slice(0, 8);
  const rest = bban.slice(8);
  const bytes = hmacBytes(ctx.secrets.key, `iban:${compact}`, rest.length);
  let fakeRest = '';
  for (let i = 0; i < rest.length; i++) {
    const b = bytes[i] ?? 0;
    fakeRest += /\d/.test(rest[i] ?? '') ? String(b % 10) : String.fromCharCode(65 + (b % 26));
  }
  const body = keep + fakeRest;
  const check = String(98 - mod97(toDigits(body + country + '00'))).padStart(2, '0');
  const fake = country + check + body;
  // Leerzeichen-Gruppierung des Originals übernehmen.
  let out = '';
  let j = 0;
  for (const ch of iban) {
    out += /\s/.test(ch) ? ch : fake[j++];
  }
  return out;
}
