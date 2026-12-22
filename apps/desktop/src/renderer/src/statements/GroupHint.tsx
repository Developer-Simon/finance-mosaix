import type { GroupSuggestion } from '@mosaix/core/statements';
import { formatCents } from '@mosaix/core/money';
import { t } from '../i18n';
import { formatMonth } from '../shell/MonthGrid';

/** Vorschlag über den Zeilen eines Auszugs: Zusammenrechnen wie in einem früheren Monat, oder einzeln lassen. */
export function GroupHint({ suggestion, busy, notice, onAccept, onKeep }: {
  suggestion: GroupSuggestion;
  busy: boolean;
  /** Sperrgrund oder Fehler dieses Hinweises. */
  notice: string | null;
  onAccept(): void;
  onKeep(): void;
}) {
  // Der Monat der Vorlage, nicht der des Auszugs.
  const month = formatMonth(suggestion.sourceMonth, { month: 'long', year: 'numeric' });
  return (
    <div className="statement-group-hint">
      <p>{t('statements.group.hint', { month, text: suggestion.text, amount: formatCents(suggestion.sumCents) })}</p>
      <button type="button" className="btn primary" disabled={busy} onClick={onAccept}>{t('statements.group.combine')}</button>
      <button type="button" className="btn" disabled={busy} onClick={onKeep}>{t('statements.group.keep')}</button>
      {notice !== null && <span role="alert">{notice}</span>}
    </div>
  );
}
