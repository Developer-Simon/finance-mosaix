/** Felder einer Umsatzzeile, die der Nutzer für den Assistenten freigeben kann. */
export type ScopeField = 'counterparty' | 'purpose' | 'direction' | 'amount' | 'date' | 'account';

/** Freigaben für eine Nachricht. Nicht freigegebene Felder verlassen den Kern nicht. */
export interface DataScope { fields: Record<ScopeField, boolean>; examples: boolean }

/** Zeile im Anhang einer Nachricht. key bleibt im Kern. mergedText: Name und Zweck stehen gemeinsam in counterparty. */
export interface AttachedRow {
  key: string; counterparty: string | null; operation: string; purpose: string;
  cents: number; date: string; accountName: string; mergedText: boolean;
}

/** Zugeschnittene Zeile, wie sie an den Assistenten geht. Fehlende Angaben sind nicht als Schlüssel vorhanden. */
export interface SentTransaction {
  ref: string; counterparty?: string; purpose?: string; direction?: 'in' | 'out'; amount?: string; date?: string; account?: string;
}
