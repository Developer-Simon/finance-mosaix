import { addDays, addMonths, datesIn, dayDiff, hmacBytes, shiftIsoYears, TERM_RE, type Context, type Secrets } from './rules.ts';

const TERM_LABEL = /laufzeit(?!ende)|\bterm\b/i;
const START_LABEL = /beginn|\bstart|valuta|wertstellung|value date/i;
const END_LABEL = /fällig|laufzeitende|anlageende|enddatum|\bende\b|maturity|end date/i;
// Allein stehende Zahl, kein Teil von Datum, Betrag, Prozentwert oder Kennung.
const BARE_NUMBER = /(?<![\p{L}\d_./,-])\d{1,3}(?![\p{L}\d_/-]|[.,]\d|\s*(?:%|€|EUR|\/))/gu;
const MONTH_CHOICES = [3, 6, 9, 12, 18, 24, 36, 48, 60];
const YEAR_CHOICES = [12, 24, 36, 48, 60];
const DAY_CHOICES = [90, 180, 270, 360, 540, 720];
// Verschiebung der Fälligkeit auf einen Werktag.
const MAX_OFFSET = 7;
// Kürzere Angaben in Tagen sind Fristen, keine Laufzeiten.
const MIN_DAYS = 28;
// So viele Zeilen darf der Wert unter seiner Beschriftung stehen (zweisprachige Beschriftungen, Tabellenköpfe).
const LABEL_DISTANCE = 3;

type Unit = 'days' | 'months' | 'years';
// Laufzeit in Monaten oder Tagen; inYears: auch in Jahren angegeben, der Ersatz muss dann ganze Jahre ergeben.
type Term = { days: boolean; length: number; inYears: boolean };
type Bare = { line: number; at: number; unit: Unit; key: string };
type Pair = { key: string; term: Term; start: string; end: string; offset: number };

function unitOf(word: string): Unit {
  if (/^[td]/i.test(word)) return 'days';
  return /^[jy]/i.test(word) ? 'years' : 'months';
}

const endOf = (start: string, term: Term, length: number): string =>
  term.days ? addDays(start, length) : addMonths(start, length);

// Zeile mit der Beschriftung und die Zeilen darunter, in denen ihr Wert stehen kann.
const below = (texts: string[], i: number): number[] =>
  Array.from({ length: LABEL_DISTANCE + 1 }, (_, k) => i + k).filter((k) => k < texts.length);

// Erstes Datum neben oder unter einer Beschriftung.
function labelledDates(texts: string[], label: RegExp): string[] {
  const out: string[] = [];
  texts.forEach((text, i) => {
    const m = label.exec(text);
    if (m === null) return;
    for (const k of below(texts, i)) {
      const date = datesIn(k === i ? text.slice(m.index) : texts[k]!)[0];
      if (date !== undefined) {
        out.push(date);
        return;
      }
    }
  });
  return out;
}

// Würfelt jede Laufzeit des Dokuments neu und rechnet die zugehörige Fälligkeit aus dem verschobenen Beginn.
export function planTerms(texts: string[], secrets: Secrets): Pick<Context, 'dates' | 'terms' | 'bareTermLines'> {
  const found = new Map<string, Term>();
  const add = (count: number, unit: Unit): string | null => {
    const days = unit === 'days';
    const length = count * (unit === 'years' ? 12 : 1);
    if (length === 0 || (days && length < MIN_DAYS)) return null;
    const key = `${days ? 'd' : 'm'}${length}`;
    const term = found.get(key) ?? { days, length, inYears: false };
    term.inYears ||= unit === 'years';
    found.set(key, term);
    return key;
  };

  for (const text of texts) {
    for (const m of text.matchAll(TERM_RE)) add(Number(m[1]), unitOf(m[2] ?? ''));
  }

  // Zahl ohne Einheit: die Einheit steht in der Beschriftung, sonst gelten Monate.
  const bares: Bare[] = [];
  texts.forEach((text, i) => {
    const label = TERM_LABEL.exec(text);
    if (label === null) return;
    const lines = below(texts, i);
    // Steht die Laufzeit schon mit Einheit da, gehören andere Zahlen nicht zu ihr.
    if (lines.some((k) => texts[k]!.search(TERM_RE) !== -1)) return;
    for (const k of lines) {
      const from = k === i ? label.index : 0;
      const m = [...texts[k]!.matchAll(BARE_NUMBER)].find((x) => x.index >= from);
      if (m === undefined) continue;
      const word = /monat|month|jahr|year|tage|days/i.exec(texts.slice(i, k + 1).join(' '));
      const unit = unitOf(word?.[0] ?? '');
      const key = add(Number(m[0]), unit);
      if (key !== null && !bares.some((b) => b.line === k && b.at === m.index)) bares.push({ line: k, at: m.index, unit, key });
      return;
    }
  });

  // Nur Beginn und Fälligkeit genannt: Die Laufzeit ergibt sich aus ihrem Abstand.
  const ranges = texts.filter((t) => TERM_LABEL.test(t)).map((t) => datesIn(t)).filter((d) => d.length === 2);
  const starts = [...labelledDates(texts, START_LABEL), ...ranges.map((d) => d[0]!)];
  const ends = [...labelledDates(texts, END_LABEL), ...ranges.map((d) => d[1]!)];
  for (const start of starts) {
    for (const end of ends) {
      const days = dayDiff(start, end);
      if (days < MIN_DAYS) continue;
      const months = Math.round(days / 30.44);
      if (Math.abs(dayDiff(addMonths(start, months), end)) <= MAX_OFFSET) add(months, 'months');
      else add(days, 'days');
    }
  }

  const all = [...new Set(texts.flatMap((text) => datesIn(text)))].sort();
  const pairs: Pair[] = [];
  for (const [key, term] of found) {
    for (const start of all) {
      const due = endOf(start, term, term.length);
      for (const end of all) {
        const offset = dayDiff(due, end);
        if (Math.abs(offset) <= MAX_OFFSET) pairs.push({ key, term, start, end, offset });
      }
    }
  }
  // Genaue Treffer zuerst, damit ein Belegdatum kurz vor dem Beginn nicht als Beginn gilt.
  pairs.sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || a.start.localeCompare(b.start));

  const terms = new Map<string, number>();
  for (const [key, term] of found) {
    const own = pairs.filter((p) => p.key === key);
    const choices = (term.days ? DAY_CHOICES : term.inYears ? YEAR_CHOICES : MONTH_CHOICES)
      .filter((n) => n !== term.length)
      // Jahresverschiebung und neue Laufzeit dürfen sich nicht zum echten Datum aufheben.
      .filter((n) => own.every((p) => addDays(endOf(shiftIsoYears(p.start, secrets.yearShift), term, n), p.offset) !== p.end));
    const [byte = 0] = hmacBytes(secrets.key, `term:${key}`, 1);
    terms.set(key, choices[byte % choices.length]!);
  }

  const dates = new Map<string, string>();
  for (const p of pairs) {
    if (dates.has(p.end)) continue;
    const start = dates.get(p.start) ?? shiftIsoYears(p.start, secrets.yearShift);
    dates.set(p.end, addDays(endOf(start, p.term, terms.get(p.key)!), p.offset));
  }

  const bareTermLines = new Map<number, Map<number, number>>();
  for (const b of bares) {
    const next = terms.get(b.key)! / (b.unit === 'years' ? 12 : 1);
    bareTermLines.set(b.line, (bareTermLines.get(b.line) ?? new Map<number, number>()).set(b.at, next));
  }
  return { dates, terms, bareTermLines };
}
