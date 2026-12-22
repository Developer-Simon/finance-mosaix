import { createContext } from 'react';
import type { ReviewTarget } from './AssistantPanel';

/** Was die Prüfung vom Assistenten sieht und tun darf. */
export interface AssistantLink {
  suggestions: ReadonlyMap<string, number>;         // Zeilenschlüssel → Kategorie
  setReview(target: ReviewTarget | null): void;     // stabile Referenz
  ask(count: number, byKey: boolean): void;         // öffnet und füllt vor, sendet nie
}

/** Vorgabe null: ohne Shell (etwa in Tests einzelner Bildschirme) gibt es keinen Assistenten. */
export const AssistantContext = createContext<AssistantLink | null>(null);
