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

export type Replacement = { kind: 'iban' | 'email' | 'birthdate' | 'digits' | 'code' | 'word'; original: string; replacement: string };
export type Context = {
  secrets: Secrets;
  allow: Set<string>;
  log: Map<string, Replacement>;
  // Betrag in Cent (ohne Vorzeichen) auf den Ersatzbetrag abbilden; fehlt es, wird mit secrets.factor multipliziert.
  mapAmount?: (absCents: number) => number;
  // Daten bis zu diesem Jahr gelten als Geburtsdatum; fehlt es, zählt nur die Beschriftung davor.
  birthYearMax?: number;
  // Aus terms.ts: Fälligkeit (ISO) auf neue Fälligkeit, Laufzeit (m12, d90) auf neue Länge in Monaten oder Tagen.
  dates?: Map<string, string>;
  terms?: Map<string, number>;
  // Laufzeiten ohne Einheit direkt an der Zahl: Zeile -> Start-Offset -> neue Zahl; bareTerms gilt für die aktuelle Zeile.
  bareTermLines?: Map<number, Map<number, number>>;
  bareTerms?: Map<number, number> | undefined;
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
// Gruppen mit Trennzeichen (z. B. ABC_123_456); direkt danach darf kein Betrag oder Datum weitergehen.
const ID_AT = sticky(
  /(?<![\p{L}0-9]|[\p{L}0-9][_\-/])[\p{L}0-9]+(?:[_\-/]+[\p{L}0-9]+)+(?![\p{L}0-9]|[_\-/]+[\p{L}0-9]|[.,]\d)/u,
);
const SEPARATED_DATE = /^(?:\d{1,2}[-/]\d{1,2}[-/](?:\d{4}|\d{2})|\d{4}[-/]\d{1,2}[-/]\d{1,2})$/;
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
// Tag, Monat (Zahl oder Name) und Jahr, auch mit Leerzeichen; oder Jahr-Monat-Tag.
const DAY_FIRST_AT = sticky(
  /(?<!\d|\d[.,])(\d{1,2})([.\-/] *(?=[\d\p{L}])| +(?=\p{L}))(?:(\d{1,2})([.\-/] *)|(\p{L}{3,9})(\.? +))((?:19|20)\d{2}|\d{2})(?![\d\p{L}]|[.,]\d)/u,
);
const YEAR_FIRST_AT = sticky(/(?<!\d|\d[.,])((?:19|20)\d{2})([.\-/])(\d{1,2})([.\-/])(\d{1,2})(?!\d|[.,]\d)/);
const BIRTH_LABEL = /(?:geburts|geboren|\bgeb\b|birth|\bborn\b)[^\d]{0,30}$/i;
// Prozentwert, z. B. ein Zinssatz.
const RATE_AT = sticky(/(?<![\p{L}\d]|\d[.,])\d{1,3}(?:[.,]\d{1,4})?(?=\s*(?:%|Prozent|p\. ?a\.))/iu);
// Dauer mit Einheit: "12 Monate", "12-monatig", "12M", "1 year(s)". Gruppe 1: Zahl, Gruppe 2: Einheit.
export const TERM_RE =
  /(?<![\p{L}\d]|\d[.,])(\d{1,3})(?=[ \t-]*(Monat(?:e|en|ig\p{L}*)?|Mon|Mte?|M|Jahre?n?|J|Tage?n?|months?|mos?|years?|yrs?|Y|days?)(?![\p{L}\d]))/giu;
const TERM_AT = sticky(TERM_RE);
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

// Zahl von 1 bis max mit der Stellenzahl des Originals, nie gleich dem Original.
function fakePart(original: string, byte: number, max: number): string {
  const limit = original.length === 1 ? 9 : max;
  let n = (byte % limit) + 1;
  if (n === Number(original)) n = (n % limit) + 1;
  return String(n).padStart(original.length, '0');
}

function fakeBirthYear(original: string, byte: number): string {
  const year = String(1950 + (byte % 40)).slice(-original.length);
  return year === original ? String(Number(year) + 1) : year;
}

type FoundDate = {
  text: string; day: string; month: string; monthName: boolean; year: string;
  build: (day: string, month: string, year: string) => string;
};

// Datum an Position i in einer der üblichen Schreibweisen; build setzt neue Teile in dieselbe Form ein.
function dateAt(text: string, i: number): FoundDate | null {
  DAY_FIRST_AT.lastIndex = i;
  const a = DAY_FIRST_AT.exec(text);
  let found: FoundDate;
  if (a !== null) {
    const [all, day = '', sep1 = '', number, sep2 = '', name, sep3 = '', year = ''] = a;
    const monthName = name !== undefined;
    found = {
      text: all, day, month: name ?? number ?? '', monthName, year,
      build: (d, m, y) => `${d}${sep1}${m}${monthName ? sep3 : sep2}${y}`,
    };
  } else {
    YEAR_FIRST_AT.lastIndex = i;
    const b = YEAR_FIRST_AT.exec(text);
    if (b === null) return null;
    const [all, year = '', sep1 = '', month = '', sep2 = '', day = ''] = b;
    found = { text: all, day, month, monthName: false, year, build: (d, m, y) => `${y}${sep1}${m}${sep2}${d}` };
  }
  if (Number(found.day) < 1 || Number(found.day) > 31) return null;
  const month = monthNumber(found);
  return month < 1 || month > 12 ? null : found;
}

function monthNumber(date: FoundDate): number {
  if (!date.monthName) return Number(date.month);
  const short = date.month.toLowerCase().slice(0, 3);
  return ['jan', 'feb', 'mär|mar|mrz|mae', 'apr', 'mai|may', 'jun', 'jul', 'aug', 'sep', 'okt|oct', 'nov', 'dez|dec']
    .findIndex((names) => names.split('|').includes(short)) + 1;
}

// Zweistellige Jahre zählen als 20xx.
function isoOf(date: FoundDate): string {
  const year = date.year.length === 2 ? `20${date.year}` : date.year;
  return `${year}-${String(monthNumber(date)).padStart(2, '0')}-${date.day.padStart(2, '0')}`;
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const dayDiff = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
export const addDays = (iso: string, days: number): string => isoDay(Date.parse(iso) + days * DAY_MS);
// Am Monatsende gilt der letzte Tag des Zielmonats.
export function addMonths(iso: string, months: number): string {
  const [y = 0, m = 0, d = 0] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return isoDay(Date.UTC(y, m - 1 + months, Math.min(d, last)));
}
export const shiftIsoYears = (iso: string, years: number): string => addMonths(iso, -12 * years);

// Alle gültigen Daten eines Textes als ISO-Datum.
export function datesIn(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const date = dateAt(text, i);
    if (date === null) continue;
    const iso = isoOf(date);
    if (!Number.isNaN(Date.parse(iso)) && isoDay(Date.parse(iso)) === iso) out.push(iso);
    i += date.text.length - 1;
  }
  return out;
}

// Geburtsdatum an Position i: an der Beschriftung davor oder am Alter erkannt. Anders als bei
// übrigen Daten, deren Jahr nur verschoben wird, werden Tag, Monat und Jahr ersetzt.
function birthDateAt(text: string, i: number, ctx: Context): Step | null {
  const date = dateAt(text, i);
  if (date === null) return null;
  const { day, month, year } = date;
  const max = ctx.birthYearMax;
  let full = Number(year);
  // Zweistellige Jahre, die weit in der Zukunft lägen, gehören ins vorige Jahrhundert.
  if (year.length === 2) full += max !== undefined && full + 2000 > max + 56 ? 1900 : 2000;
  if (!BIRTH_LABEL.test(text.slice(0, i)) && (max === undefined || full > max)) return null;

  const [d = 0, mo = 0, y = 0] = hmacBytes(ctx.secrets.key, `birthdate:${date.text}`, 3);
  const others = MONTHS.filter((_, k) => k + 1 !== monthNumber(date));
  const newMonth = date.monthName ? others[mo % others.length]! : fakePart(month, mo, 12);
  return replaceWith(ctx, 'birthdate', date.text, date.build(fakePart(day, d, 28), newMonth, fakeBirthYear(year, y)));
}

// Fälligkeit, die zur neu gewürfelten Laufzeit passen muss.
function maturityAt(text: string, i: number, ctx: Context): Step | null {
  if (ctx.dates === undefined || ctx.dates.size === 0) return null;
  const date = dateAt(text, i);
  const next = date === null ? undefined : ctx.dates.get(isoOf(date));
  if (date === null || next === undefined) return null;
  const [y = '', m = '', d = ''] = next.split('-');
  const like = (part: string, original: string): string => String(Number(part)).padStart(original.length, '0');
  const name = MONTHS[Number(m) - 1]!;
  const month = !date.monthName ? like(m, date.month) : date.month.length > 3 ? name : name.slice(0, 3);
  return { kind: 'date', out: date.build(like(d, date.day), month, y.slice(-date.year.length)), len: date.text.length };
}

function termAt(text: string, i: number, ctx: Context): Step | null {
  const bare = ctx.bareTerms?.get(i);
  if (bare !== undefined) return { kind: 'date', out: String(bare), len: /^\d+/.exec(text.slice(i))![0].length };
  if (ctx.terms === undefined) return null;
  TERM_AT.lastIndex = i;
  const m = TERM_AT.exec(text);
  if (m === null) return null;
  const [number, , unit = ''] = m;
  const years = /^[jy]/i.test(unit);
  const key = /^[td]/i.test(unit) ? `d${Number(number)}` : `m${Number(number) * (years ? 12 : 1)}`;
  const next = ctx.terms.get(key);
  return next === undefined ? null : { kind: 'date', out: String(years ? next / 12 : next), len: number.length };
}

// Prozentwert mit gleicher Stellenzahl, unabhängig vom Betragsfaktor: Aus einem bekannten Zinssatz
// ließe sich der Faktor sonst ausrechnen.
function fakeRate(original: string, key: string): string {
  const bytes = hmacBytes(key, `rate:${original}`, original.length);
  let out = '';
  for (let i = 0; i < original.length; i++) {
    const ch = original.charAt(i);
    const b = bytes[i] ?? 0;
    if (!/\d/.test(ch)) out += ch;
    else out += String(i === 0 ? (b % 9) + 1 : b % 10);
  }
  if (out !== original) return out;
  const first = Number(original.charAt(0));
  return String((first % 9) + 1) + original.slice(1);
}

// Kennung aus Gruppen mit Trennzeichen. Einzeln wären die Gruppen zu kurz für die Regeln unten.
function separatedIdAt(text: string, i: number, ctx: Context): Step | null {
  const id = matchAt(ID_AT, text, i);
  if (id === null || SEPARATED_DATE.test(id)) return null;
  // Jahreszahlen zählen nicht mit, damit Zeiträume wie 2024/2025 lesbar bleiben.
  const digits = id.split(/[_\-/]+/).filter((g) => !/^(?:199\d|20\d{2})$/.test(g)).join('').replace(/\D/g, '').length;
  if (digits < (id.includes('_') ? 3 : 4)) return null;
  const { key } = ctx.secrets;
  const out = id.replace(/[\p{L}0-9]+/gu, (group, at: number) => {
    if (!LETTER_TEST.test(group)) return fakeDigits(group, `${key}:${id}:${at}`);
    if (/\d/.test(group)) return fakeCode(group, key);
    return ctx.allow.has(group.toLowerCase()) ? group : fakeWord(group, key);
  });
  return replaceWith(ctx, 'code', id, out);
}

function tryAt(text: string, i: number, ctx: Context, overrides?: Map<number, number>): Step | null {
  const { secrets } = ctx;

  const iban = matchAt(IBAN_AT, text, i);
  if (iban !== null) return replaceWith(ctx, 'iban', iban, fakeIban(iban, ctx));

  const email = matchAt(EMAIL_AT, text, i);
  if (email !== null) {
    return replaceWith(ctx, 'email', email, `user${fakeEmailNumber(email, secrets.key)}@example.org`);
  }

  const birth = birthDateAt(text, i, ctx);
  if (birth !== null) return birth;

  const planned = maturityAt(text, i, ctx) ?? termAt(text, i, ctx);
  if (planned !== null) return planned;

  const id = separatedIdAt(text, i, ctx);
  if (id !== null) return id;

  const date = matchAt(DATE_AT, text, i);
  if (date !== null) return { kind: 'date', out: shiftDates(date, secrets.yearShift), len: date.length };

  const rate = matchAt(RATE_AT, text, i);
  if (rate !== null) return { kind: 'amount', out: fakeRate(rate, secrets.key), len: rate.length };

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

export function hmacBytes(key: string, input: string, count: number): number[] {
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
