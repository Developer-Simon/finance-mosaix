import type { DocumentDecisions, DocumentPlan } from '@mosaix/core/documents';
import { DocumentEntries } from './DocumentEntries';
import { DocumentHoldings } from './DocumentHoldings';
import { DocumentInterest } from './DocumentInterest';

export interface DocumentReviewProps {
  plan: DocumentPlan;
  decisions: DocumentDecisions;
  /** Eine Anfrage läuft: die Liste bleibt stehen, bis die neueste Antwort da ist. */
  busy: boolean;
  onChange(next: DocumentDecisions): void;
  /** Steigt der Zähler, springt die Prüfung zur ersten offenen Stelle. */
  focusRequest?: number;
}

/** Prüfung der Broker-Belege: die Vorgänge aus dem zuletzt gültigen Plan. */
export function DocumentReview({ plan, decisions, busy, onChange, focusRequest }: DocumentReviewProps) {
  return (
    <div className="document-review" aria-busy={busy || undefined}>
      <DocumentEntries plan={plan} decisions={decisions} onChange={onChange} focusRequest={focusRequest} />
      <DocumentHoldings plan={plan} decisions={decisions} onChange={onChange} />
      <DocumentInterest plan={plan} decisions={decisions} onChange={onChange} />
    </div>
  );
}
