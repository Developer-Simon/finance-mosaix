// Gemeinsame Typen des Vorschlagsmoduls.

/** Eine gelernte Buchung: Text, Kategorie (null bei Teilbuchung oder ohne Kategorie) und Excel-Herkunft. */
export interface LearnedBooking { text: string; categoryId: number | null; fromExcel: boolean }

export interface LearnedIndex {
  parties: Map<string, LearnedBooking[]>;   // mit Auszugs-Herkunft, Schlüssel partyKey; jüngste zuerst
  texts: Map<string, LearnedBooking[]>;     // Buchungen ohne Gegenpartei-Zuordnung, Schlüssel normalizeParty(text); jüngste zuerst
}

export interface SuggestionRule { id: number; kind: 'exact' | 'contains'; pattern: string; text: string | null; categoryId: number | null }
export type RuleInput = Omit<SuggestionRule, 'id'>;

export interface LearnedEntry { key: string; text: string | null; categoryId: number | null; mixed: boolean; count: number }
export interface RuleOverview { rules: SuggestionRule[]; learned: LearnedEntry[]; disabled: { id: number; key: string }[] }
