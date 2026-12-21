import type { Replacement } from './rules.ts';
import type { PageText, TextItem } from './types.ts';

export type Leak = { kind: 'name' | 'original' | 'email' | 'iban'; text: string; page: number };

// Vergleich ohne Groß-/Kleinschreibung, Umlaute in beiden Schreibweisen (ä/ae, ö/oe, ü/ue, ß/ss).
function normalize(s: string): string {
  return s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
}

function occurrences(haystack: string, needle: string): number {
  let count = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) count++;
  return count;
}

const EMAIL_RE = /[\p{L}0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;
const WHITESPACE = /\s/g;

// Kompakte Variante ohne Whitespace: fängt Wörter und Werte, die über Item-Grenzen geteilt sind.
function compact(s: string): string {
  return normalize(s.replace(WHITESPACE, ''));
}

// Kurze Originale (< 6 Zeichen) zählen nur, wenn sie genau an Item-Grenzen beginnen und enden.
const SHORT = 6;

// Start- und Endpositionen der Items in der kompakten Zeichenfolge (leere Items fallen weg).
function itemBounds(items: TextItem[]): { starts: Set<number>; ends: Set<number> } {
  const starts = new Set<number>();
  const ends = new Set<number>();
  let pos = 0;
  for (const it of items) {
    const len = compact(it.str).length;
    if (len === 0) continue;
    starts.add(pos);
    pos += len;
    ends.add(pos);
  }
  return { starts, ends };
}

// Zählt Fundstellen von needle in hay; bei kurzen Needles nur solche, die an Item-Grenzen liegen.
function countFindings(hay: string, needle: string, items: TextItem[]): number {
  if (needle.length >= SHORT) return occurrences(hay, needle);
  const { starts, ends } = itemBounds(items);
  let count = 0;
  for (let i = 0; i + needle.length <= hay.length; ) {
    if (starts.has(i) && ends.has(i + needle.length) && hay.startsWith(needle, i)) {
      count++;
      i += needle.length;
    } else {
      i++;
    }
  }
  return count;
}

export function findLeaks(pages: PageText[], opts: { names: string[]; replacements: Replacement[] }): Leak[] {
  const leaks: Leak[] = [];
  const nameWords = opts.names
    .flatMap((n) => n.split(/\s+/))
    .filter((w) => w.length >= 3)
    .map((w) => ({ word: w, needle: compact(w) }));
  const originals = opts.replacements
    .filter((r) => r.kind !== 'iban' && r.kind !== 'email' && r.kind !== 'word' && r.original.length >= 4)
    .map((r) => ({ original: r.original, needle: compact(r.original) }));
  // Wort-Originale zählen nur als ganzes Wort (Tokens), nicht als Teilstring.
  const wordOriginals = opts.replacements
    .filter((r) => r.kind === 'word' && r.original.length >= 4)
    .map((r) => ({ original: r.original, token: normalize(r.original) }));
  const ibans = opts.replacements
    .filter((r) => r.kind === 'iban')
    .map((r) => ({ iban: r.original.replace(WHITESPACE, '').toUpperCase() }));

  pages.forEach((p, idx) => {
    const page = idx + 1;
    // Items ohne Trenner verbinden: so zählt jede Fundstelle genau einmal, auch über Item-Grenzen.
    const hay = compact(p.items.map((it) => it.str).join(''));
    // E-Mails brauchen Wortgrenzen, daher der Text mit Leerzeichen zwischen den Items.
    const text = p.items.map((it) => it.str).join(' ');

    for (const { word, needle } of nameWords) {
      for (let n = occurrences(hay, needle); n > 0; n--) leaks.push({ kind: 'name', text: word, page });
    }
    for (const { original, needle } of originals) {
      for (let n = countFindings(hay, needle, p.items); n > 0; n--) leaks.push({ kind: 'original', text: original, page });
    }
    const tokens = normalize(text).split(/[^\p{L}]+/u);
    for (const { original, token } of wordOriginals) {
      for (const t of tokens) {
        if (t === token) leaks.push({ kind: 'original', text: original, page });
      }
    }
    for (const m of text.matchAll(EMAIL_RE)) {
      if (!m[0].toLowerCase().endsWith('@example.org')) leaks.push({ kind: 'email', text: m[0], page });
    }
    const rawHay = p.items.map((it) => it.str).join('').replace(WHITESPACE, '').toUpperCase();
    for (const { iban } of ibans) {
      for (let n = occurrences(rawHay, iban); n > 0; n--) leaks.push({ kind: 'iban', text: iban, page });
    }
  });

  return leaks;
}
