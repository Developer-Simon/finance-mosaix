import type { Replacement } from './rules.ts';
import type { PageText } from './types.ts';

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
const IBAN_RE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g;

export function findLeaks(pages: PageText[], opts: { names: string[]; replacements: Replacement[] }): Leak[] {
  const leaks: Leak[] = [];
  const nameWords = opts.names
    .flatMap((n) => n.split(/\s+/))
    .filter((w) => w.length >= 3)
    .map((w) => ({ word: w, needle: normalize(w) }));
  const originals = opts.replacements
    .filter((r) => r.kind !== 'iban' && r.kind !== 'email' && r.original.length >= 4)
    .map((r) => ({ original: r.original, needle: normalize(r.original) }));
  const ibans = new Set(
    opts.replacements.filter((r) => r.kind === 'iban').map((r) => r.original.replace(/\s+/g, '').toUpperCase()),
  );

  pages.forEach((p, idx) => {
    const page = idx + 1;
    // Items zu einem Seitentext verbinden, damit Wörter über Item-Grenzen gefunden werden.
    const text = p.items.map((it) => it.str).join(' ');
    const hay = normalize(text);

    for (const { word, needle } of nameWords) {
      for (let n = occurrences(hay, needle); n > 0; n--) leaks.push({ kind: 'name', text: word, page });
    }
    for (const { original, needle } of originals) {
      for (let n = occurrences(hay, needle); n > 0; n--) leaks.push({ kind: 'original', text: original, page });
    }
    for (const m of text.matchAll(EMAIL_RE)) {
      if (!m[0].toLowerCase().endsWith('@example.org')) leaks.push({ kind: 'email', text: m[0], page });
    }
    for (const m of text.matchAll(IBAN_RE)) {
      if (ibans.has(m[0].replace(/\s+/g, '').toUpperCase())) leaks.push({ kind: 'iban', text: m[0], page });
    }
  });

  return leaks;
}
