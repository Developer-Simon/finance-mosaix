import { createContext } from 'react';
import type { BalanceSubject, DataScope, RowSuggestion } from '../api/assistant';
import type { ReviewTarget } from './AssistantPanel';

/** Schritt des Auszugs-Imports. */
export type ImportStep = 'files' | 'accounts' | 'preview' | 'commit';

/** Was der Auszugs-Import vom Assistenten sieht und tun darf. */
export interface AssistantLink {
  suggestions: ReadonlyMap<string, RowSuggestion>;  // je Zeilenschlüssel
  rows: DataScope['rows'];                          // welche Zeilen anhängen
  replaceRules: boolean;                            // Vorschläge ersetzen auch Regeln
  setStep(step: ImportStep | null): void;           // stabile Referenz; null beim Aushängen
  setReview(target: ReviewTarget | null): void;     // stabile Referenz
  ask?(count: number, byKey: boolean): void;        // öffnet und füllt vor, sendet nie; fehlt, wenn ausgeblendet
  askBalance?(subject: BalanceSubject, byKey: boolean): void;  // öffnet und füllt vor, sendet nie; fehlt, wenn ausgeblendet
}

/** Vorgabe null: ohne Shell (etwa in Tests einzelner Bildschirme) gibt es keinen Assistenten. */
export const AssistantContext = createContext<AssistantLink | null>(null);
