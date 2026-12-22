// Gemeinsame Typen des Vorschlagsmoduls.

/** Eine gelernte Buchung: Text, Kategorie (null bei Teilbuchung oder ohne Kategorie) und Excel-Herkunft. */
export interface LearnedBooking { text: string; categoryId: number | null; fromExcel: boolean; date: string }

export interface LearnedIndex {
  parties: Map<string, LearnedBooking[]>;   // mit Auszugs-Herkunft, Schlüssel partyKey; jüngste zuerst
  texts: Map<string, LearnedBooking[]>;     // Buchungen ohne Gegenpartei-Zuordnung, Schlüssel normalizeParty(text); jüngste zuerst
}

export interface SuggestionRule { id: number; kind: 'exact' | 'contains'; pattern: string; text: string | null; categoryId: number | null }
export type RuleInput = Omit<SuggestionRule, 'id'>;

export interface LearnedEntry { key: string; text: string | null; categoryId: number | null; mixed: boolean; count: number }
export interface RuleOverview { rules: SuggestionRule[]; learned: LearnedEntry[]; disabled: { id: number; key: string }[] }

/** Eingabe für einen Umsatz: Gegenpartei (falls die Bank eine liefert), Vorgang, Zweck und Betrag in Cent. */
export interface SuggestInput { counterparty: string | null; operation: string; purpose: string; cents: number }

/** Woher ein Vorschlag stammt; die Oberfläche baut daraus den Satz. */
export type SuggestionSource =
  | { kind: 'rule' }
  | { kind: 'learned'; count: number }
  | { kind: 'excel'; text: string }
  | { kind: 'booking'; text: string }
  | { kind: 'keyword'; word: string }
  | { kind: 'assistant' };

/** Ergebnis für einen Umsatz. textSource und categorySource sind null, wenn der Rückfall greift. */
export interface Suggestion {
  text: string; textSource: SuggestionSource | null;
  categoryId: number | null; categorySource: SuggestionSource | null;
}

/** Was eine Stufe für einen Umsatz liefert; jedes Feld ist optional. */
export interface PartialSuggestion {
  text?: { value: string; source: SuggestionSource };
  category?: { value: number; source: SuggestionSource };
}

/** Eine Stufe bekommt alle Umsätze auf einmal, damit eine spätere Stufe asynchron rechnen kann. Ergebnis in gleicher Reihenfolge. */
export interface Suggester { id: string; manual: boolean; suggest(inputs: readonly SuggestInput[]): PartialSuggestion[] | Promise<PartialSuggestion[]> }
