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
export type Context = {
  secrets: Secrets;
  allow: Set<string>;
  log: Map<string, Replacement>;
  // Betrag in Cent (ohne Vorzeichen) auf den Ersatzbetrag abbilden; fehlt es, wird mit secrets.factor multipliziert.
  mapAmount?: (absCents: number) => number;
};

// Eine geänderte Stelle im Text: [start, end) wird durch replacement ersetzt.
export type Match = { start: number; end: number; replacement: string; kind: Replacement['kind'] | 'date' | 'amount' | 'year' };

const CONSONANTS = 'bcdfghjklmnprstvwz';
const VOWELS = 'aeiou';
const LETTER_TEST = /\p{L}/u;

// Sticky-Kopie (y), damit jede Regel nur an der aktuellen Position prüft.
function sticky(re: RegExp): RegExp {
  return new RegExp(re.source, re.flags.replace('g', '') + 'y');
}

const IBAN_AT = sticky(
  /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[A-Z0-9]{12,30}|(?: [A-Z0-9]{4}){3,7}(?: [A-Z0-9]{1,2})?)(?![A-Za-z0-9])/,
);
const EMAIL_AT = sticky(
  /(?<![\p{L}0-9._%+\-])[\p{L}0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}(?![A-Za-z0-9])/u,
);
const DATE_AT = sticky(DATE_RE);
const AMOUNT_AT = sticky(AMOUNT_RE);
const YEAR_AT = sticky(YEAR_RE);
// Gruppen nur verbinden, wenn danach keine Ziffer und kein Dezimal-/Tausendertrenner mit Ziffer folgt (Datum, Betrag).
const DIGITS_AT = sticky(/(?<![A-Za-z0-9])\d+(?: \d+(?!\d|[.,]\d))*(?![A-Za-z0-9])/);
const CODE_AT = sticky(/(?<![\p{L}0-9])[\p{L}0-9]{4,}(?![\p{L}0-9])/u);
const WORD_AT = sticky(/(?<!\p{L})\p{L}+/u);

type Step = { kind: Match['kind']; out: string; len: number };

function matchAt(re: RegExp, text: string, i: number): string | null {
  re.lastIndex = i;
  const r = re.exec(text);
  return r ? r[0] : null;
}

function replaceWith(ctx: Context, kind: Replacement['kind'], original: string, replacement: string): Step {
  ctx.log.set(`${kind}:${original}`, { kind, original, replacement });
  return { kind, out: replacement, len: original.length };
}

const AMOUNT_FULL = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-?)$/;

// Ersetzt einen Betrag so, dass Vorzeichen-, Tausenderpunkt- und Nachstellungs-Stil des Originals erhalten bleiben.
export function formatAmountLike(original: string, cents: number): string {
  const m = AMOUNT_FULL.exec(original);
  if (m === null) return original;
  const [, lead = '', intPart = '', dec = '', trail = ''] = m;
  const origAbs = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
  const abs = Math.abs(cents);
  const useDots = intPart.includes('.') || (origAbs < 100_000 && abs >= 100_000);
  const whole = String(Math.floor(abs / 100));
  const number = `${useDots ? groupThousands(whole) : whole},${String(abs % 100).padStart(2, '0')}`;
  const negative = cents < 0;
  if (lead !== '') {
    const sign = negative ? (lead === '+' ? '-' : lead) : '+';
    return `${sign}${number}`;
  }
  if (trail === '-') return `${number}${negative ? '-' : ''}`;
  return `${negative ? '-' : ''}${number}`;
}

// Liefert alle geänderten Stellen von links nach rechts. overrides: Start-Offset -> neuer Betrag in Cent mit Vorzeichen.
export function scanText(text: string, ctx: Context, overrides?: Map<number, number>): Match[] {
  const matches: Match[] = [];
  let i = 0;
  while (i < text.length) {
    const step = tryAt(text, i, ctx, overrides);
    if (step !== null) {
      const original = text.slice(i, i + step.len);
      if (step.out !== original) matches.push({ start: i, end: i + step.len, replacement: step.out, kind: step.kind });
      i += step.len;
    } else {
      i++;
    }
  }
  return matches;
}

function applyMatches(text: string, matches: Match[]): string {
  let out = '';
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.start) + m.replacement;
    last = m.end;
  }
  return out + text.slice(last);
}

function fakeDigits(original: string, key: string): string {
  const count = original.replace(/ /g, '').length;
  const bytes = hmacBytes(key, `digits:${original}`, count);
  let k = 0;
  let out = '';
  for (const ch of original) {
    out += ch === ' ' ? ch : String((bytes[k++] ?? 0) % 10);
  }
  return out;
}

function fakeCode(original: string, key: string): string {
  const bytes = hmacBytes(key, `code:${original}`, original.length);
  let out = '';
  for (let i = 0; i < original.length; i++) {
    const ch = original.charAt(i);
    const b = bytes[i] ?? 0;
    if (/\d/.test(ch)) out += String(b % 10);
    else if (ch !== ch.toLowerCase()) out += String.fromCharCode(65 + (b % 26));
    else out += String.fromCharCode(97 + (b % 26));
  }
  return out;
}

// Gleiche Länge, nur ASCII, Konsonant-Vokal-Wechsel; Schreibweise des Originals bleibt erhalten.
function fakeWord(original: string, key: string): string {
  const bytes = hmacBytes(key, `word:${original.toLowerCase()}`, original.length);
  let s = '';
  for (let i = 0; i < original.length; i++) {
    const b = bytes[i] ?? 0;
    s += i % 2 === 0 ? CONSONANTS.charAt(b % CONSONANTS.length) : VOWELS.charAt(b % VOWELS.length);
  }
  if (original === original.toUpperCase()) return s.toUpperCase();
  if (original.charAt(0) !== original.charAt(0).toLowerCase()) return s.charAt(0).toUpperCase() + s.slice(1);
  return s;
}

function fakeEmailNumber(email: string, key: string): number {
  const b = hmacBytes(key, `email:${email}`, 3);
  return (b[0] ?? 0) * 65536 + (b[1] ?? 0) * 256 + (b[2] ?? 0);
}

function tryAt(text: string, i: number, ctx: Context, overrides?: Map<number, number>): Step | null {
  const { secrets } = ctx;

  const iban = matchAt(IBAN_AT, text, i);
  if (iban !== null) return replaceWith(ctx, 'iban', iban, fakeIban(iban, ctx));

  const email = matchAt(EMAIL_AT, text, i);
  if (email !== null) {
    return replaceWith(ctx, 'email', email, `user${fakeEmailNumber(email, secrets.key)}@example.org`);
  }

  const date = matchAt(DATE_AT, text, i);
  if (date !== null) return { kind: 'date', out: shiftDates(date, secrets.yearShift), len: date.length };

  const amount = matchAt(AMOUNT_AT, text, i);
  if (amount !== null) {
    const m = AMOUNT_FULL.exec(amount);
    const [, lead = '', intPart = '', dec = ''] = m ?? [];
    const absCents = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
    const negative = lead === '-' || lead === '−' || (m?.[4] === '-');
    const mapped = ctx.mapAmount ? ctx.mapAmount(absCents) : Math.round(absCents * secrets.factor);
    const cents = overrides?.get(i) ?? (negative ? -mapped : mapped);
    return { kind: 'amount', out: formatAmountLike(amount, cents), len: amount.length };
  }

  const year = matchAt(YEAR_AT, text, i);
  if (year !== null) return { kind: 'year', out: shiftDates(year, secrets.yearShift), len: year.length };

  const digits = matchAt(DIGITS_AT, text, i);
  if (digits !== null && digits.replace(/ /g, '').length >= 4) {
    return replaceWith(ctx, 'digits', digits, fakeDigits(digits, secrets.key));
  }

  const code = matchAt(CODE_AT, text, i);
  if (code !== null && LETTER_TEST.test(code) && /\d/.test(code)) {
    return replaceWith(ctx, 'code', code, fakeCode(code, secrets.key));
  }

  const word = matchAt(WORD_AT, text, i);
  if (word !== null && word.length >= 3) {
    if (ctx.allow.has(word.toLowerCase())) return { kind: 'word', out: word, len: word.length };
    return replaceWith(ctx, 'word', word, fakeWord(word, secrets.key));
  }

  return null;
}

// Ein Durchlauf von links nach rechts: jede Stelle wird höchstens einmal ersetzt.
export function anonymizeText(text: string, ctx: Context): string {
  return applyMatches(text, scanText(text, ctx));
}

// Buchstaben werden zu Zahlen (A=10 … Z=35), dann mod 97.
export function toDigits(s: string): string {
  return s.toUpperCase().replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
}

export function mod97(digits: string): number {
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
