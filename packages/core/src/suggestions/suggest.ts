import type { Db } from '../db/database';
import { KEYWORDS, partyKey } from './keywords';
import { buildLearnedIndex, latestText, majorityCategory } from './learned';
import { containsWords, displayName, foldWords, normalizeParty } from './normalize';
import type { LearnedBooking, LearnedIndex, PartialSuggestion, SuggestInput, Suggester, Suggestion, SuggestionSource } from './types';

// Längste Wortfolge, die als Text einer übrigen Buchung gesucht wird.
const MAX_PHRASE_WORDS = 8;

// Gegenpartei, sonst der Vorgang: so liest jede Stufe das Feld.
const partyText = (input: SuggestInput): string => (input.counterparty ? input.counterparty : input.operation);

interface RuleRow { id: number; kind: 'exact' | 'contains'; normalized: string; text: string | null; category_id: number | null }

/** Stufe 1: festgelegte Regeln. Je Feld gewinnt die erste passende Regel: „ist“ vor „enthält“, längeres Muster, neuere Regel. */
function rulesStage(db: Db): Suggester {
  return {
    id: 'rules',
    manual: true,
    suggest(inputs) {
      const rules = db.prepare(
        "SELECT id, kind, normalized, text, category_id FROM suggestion_rules WHERE kind IN ('exact', 'contains')",
      ).all() as RuleRow[];
      return inputs.map((input) => {
        const key = partyKey(input);
        const party = foldWords(partyText(input));
        const purpose = foldWords(input.purpose);
        const hits = rules
          .filter((r) => (r.kind === 'exact' ? r.normalized === key : containsWords(party, r.normalized) || containsWords(purpose, r.normalized)))
          .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'exact' ? -1 : 1)
            || b.normalized.length - a.normalized.length || b.id - a.id);
        const out: PartialSuggestion = {};
        const text = hits.find((r) => r.text !== null);
        if (text) out.text = { value: text.text!, source: { kind: 'rule' } };
        const category = hits.find((r) => r.category_id !== null);
        if (category) out.category = { value: category.category_id!, source: { kind: 'rule' } };
        return out;
      });
    },
  };
}

/** Stufe 2: gelernt aus Auszügen, nach Gegenpartei. Die Kategorie nur bei klarer Mehrheit. */
function learnedStage(getIndex: () => LearnedIndex): Suggester {
  return {
    id: 'learned',
    manual: false,
    suggest(inputs) {
      const index = getIndex();
      return inputs.map((input) => {
        const bookings = index.parties.get(partyKey(input));
        if (!bookings) return {};
        const source: SuggestionSource = { kind: 'learned', count: bookings.length };
        const out: PartialSuggestion = {};
        const text = latestText(bookings);
        if (text !== null) out.text = { value: text, source };
        const { categoryId } = majorityCategory(bookings);
        if (categoryId !== null) out.category = { value: categoryId, source };
        return out;
      });
    },
  };
}

// Quelle einer übrigen Buchung: Excel oder Hand, nach der jüngsten Buchung.
function bookingSource(bookings: readonly LearnedBooking[], text: string): SuggestionSource {
  return bookings[0]!.fromExcel ? { kind: 'excel', text } : { kind: 'booking', text };
}

/** Wortfolgen aus Gegenpartei (bzw. Vorgang) und Zweck, bis acht Wörter lang. */
function phrasesOf(input: SuggestInput): string[] {
  const out = new Set<string>();
  for (const field of [normalizeParty(partyText(input)), normalizeParty(input.purpose)]) {
    const words = field.split(' ').filter((w) => w !== '');
    for (let i = 0; i < words.length; i++) {
      for (let j = i; j < Math.min(words.length, i + MAX_PHRASE_WORDS); j++) out.add(words.slice(i, j + 1).join(' '));
    }
  }
  return [...out];
}

/** Stufe 3: übrige Buchungen (Excel, von Hand), nach normalisiertem Text. Je Feld der längste Treffer, bei Gleichstand der mit mehr Buchungen. */
function bookingsStage(getIndex: () => LearnedIndex): Suggester {
  return {
    id: 'bookings',
    manual: false,
    suggest(inputs) {
      const index = getIndex();
      return inputs.map((input) => {
        const hits = phrasesOf(input)
          .map((key) => ({ key, bookings: index.texts.get(key) }))
          .filter((h): h is { key: string; bookings: LearnedBooking[] } => h.bookings !== undefined)
          .sort((a, b) => b.key.length - a.key.length || b.bookings.length - a.bookings.length);
        const out: PartialSuggestion = {};
        for (const hit of hits) {
          const text = latestText(hit.bookings);
          if (out.text === undefined && text !== null) out.text = { value: text, source: bookingSource(hit.bookings, text) };
          const { categoryId } = majorityCategory(hit.bookings);
          if (out.category === undefined && categoryId !== null) {
            out.category = { value: categoryId, source: bookingSource(hit.bookings, latestText(hit.bookings) ?? hit.bookings[0]!.text) };
          }
        }
        return out;
      });
    },
  };
}

interface CategoryRow { id: number; parent_id: number | null; name: string }

// Ergebnis eines Namens: die Kategorie, „fehlt“ (nächster Name) oder „mehrdeutig“ (Suche beendet).
type NameMatch = { id: number } | 'missing' | 'ambiguous';

// Ein Name aus der Schlüsselwort-Tabelle: Unterkategorien zuerst, dann Hauptkategorien.
function resolveName(categories: readonly CategoryRow[], name: string): NameMatch {
  const key = foldWords(name);
  const subs = categories.filter((c) => c.parent_id !== null && foldWords(c.name) === key);
  if (subs.length > 0) return subs.length === 1 ? { id: subs[0]!.id } : 'ambiguous';
  const tops = categories.filter((c) => c.parent_id === null && foldWords(c.name) === key);
  if (tops.length === 0) return 'missing';
  return tops.length === 1 ? { id: tops[0]!.id } : 'ambiguous';
}

// Alle Schlüsselwörter, das längste zuerst; Vergleichsform und Richtung vorab festgelegt.
const KEYWORD_LIST = KEYWORDS.flatMap((entry) => entry.words.map((word) => ({
  word, key: foldWords(word), categories: entry.categories, direction: entry.direction,
})))
  .sort((a, b) => b.key.length - a.key.length);

/** Stufe 4: Schlüsselwörter, nur Kategorie. Gegenpartei vor Verwendungszweck; Ausgaben nur bei Abgängen, Einnahmen nur bei Eingängen. */
function keywordsStage(db: Db): Suggester {
  return {
    id: 'keywords',
    manual: false,
    suggest(inputs) {
      const categories = db.prepare('SELECT id, parent_id, name FROM categories').all() as CategoryRow[];
      return inputs.map((input) => {
        const direction = input.cents < 0 ? 'out' : input.cents > 0 ? 'in' : null;
        if (direction === null) return {};
        for (const field of [foldWords(partyText(input)), foldWords(input.purpose)]) {
          for (const keyword of KEYWORD_LIST) {
            if (keyword.direction !== direction || !containsWords(field, keyword.key)) continue;
            for (const name of keyword.categories) {
              const match = resolveName(categories, name);
              // Mehrdeutig beendet die Suche für diesen Umsatz; fehlend geht zum nächsten Namen.
              if (match === 'ambiguous') return {};
              if (match !== 'missing') return { category: { value: match.id, source: { kind: 'keyword', word: keyword.word } } };
            }
          }
        }
        return {};
      });
    },
  };
}

/** Die Stufen in fester Reihenfolge. Das Buchungsverzeichnis wird je Aufruf einmal gebaut und von Stufe 2 und 3 geteilt. */
export function defaultSuggesters(db: Db): Suggester[] {
  let index: LearnedIndex | null = null;
  const getIndex = (): LearnedIndex => (index ??= buildLearnedIndex(db));
  return [rulesStage(db), learnedStage(getIndex), bookingsStage(getIndex), keywordsStage(db)];
}

/**
 * Vorschläge für alle Umsätze. Je Feld gilt die erste Stufe, die etwas liefert. Bei abgeschalteter Gegenpartei
 * zählen nur Stufen mit manual. Ohne Treffer ist der Text die lesbare Gegenpartei, ohne Gegenpartei der Vorgang.
 */
export async function suggestAll(db: Db, inputs: readonly SuggestInput[], suggesters: Suggester[] = defaultSuggesters(db)): Promise<Suggestion[]> {
  if (inputs.length === 0) return [];
  const off = new Set((db.prepare("SELECT normalized FROM suggestion_rules WHERE kind = 'off'").all() as { normalized: string }[])
    .map((r) => r.normalized));
  const results: PartialSuggestion[][] = [];
  for (const suggester of suggesters) results.push(await suggester.suggest(inputs));

  return inputs.map((input, i) => {
    const disabled = off.has(partyKey(input));
    let text: PartialSuggestion['text'];
    let category: PartialSuggestion['category'];
    suggesters.forEach((suggester, k) => {
      if (disabled && !suggester.manual) return;
      const partial = results[k]![i];
      if (text === undefined && partial?.text) text = partial.text;
      if (category === undefined && partial?.category) category = partial.category;
    });
    return {
      text: text?.value ?? displayName(partyText(input)),
      textSource: text?.source ?? null,
      categoryId: category?.value ?? null,
      categorySource: category?.source ?? null,
    };
  });
}
