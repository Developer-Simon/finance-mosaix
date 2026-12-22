/** Felder einer Umsatzzeile, die der Nutzer für den Assistenten freigeben kann. */
export type ScopeField = 'counterparty' | 'purpose' | 'direction' | 'amount' | 'date' | 'account';

/** Freigaben für eine Nachricht. Nicht freigegebene Felder verlassen den Kern nicht.
 * examplesMonths: Zeitraum für frühere Buchungen in Monaten, null heißt alle. rows: Umsätze ohne Kategorie oder alle.
 * replaceRules: darf der Assistent eigene Regeln ersetzen. memory: darf der Assistent Notizen merken und abrufen. */
export interface DataScope {
  fields: Record<ScopeField, boolean>;
  examples: boolean;
  examplesMonths: 3 | 12 | null;
  rows: 'uncategorised' | 'all';
  replaceRules: boolean;
  memory: boolean;
}

/** Zeile im Anhang einer Nachricht. key bleibt im Kern. mergedText: Name und Zweck stehen gemeinsam in counterparty. */
export interface AttachedRow {
  key: string; counterparty: string | null; operation: string; purpose: string;
  cents: number; date: string; accountName: string; mergedText: boolean;
}

/** Zugeschnittene Zeile, wie sie an den Assistenten geht. Fehlende Angaben sind nicht als Schlüssel vorhanden. */
export interface SentTransaction {
  ref: string; counterparty?: string; purpose?: string; direction?: 'in' | 'out'; amount?: string; date?: string; account?: string;
}
