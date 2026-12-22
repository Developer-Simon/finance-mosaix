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
      <p>
        <strong>{t('statements.group.hint', { month })}</strong>
        <span className="hint-detail">{t('statements.group.hintDetail', { text: suggestion.text, amount: formatCents(suggestion.sumCents) })}</span>
      </p>
      <div className="hint-actions">
        <button type="button" className="btn" disabled={busy} onClick={onKeep}>{t('statements.group.keep')}</button>
        <button type="button" className="btn tinted" disabled={busy} onClick={onAccept}>{t('statements.group.combine')}</button>
      </div>
      {notice !== null && <span role="alert">{notice}</span>}
    </div>
  );
}
