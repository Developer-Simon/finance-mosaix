import { useState } from 'react';
import type { CommitBody, DiffAction, ImportSession, ImportsApi, CommitResult, SheetDiff } from '../api/imports';
import { errorText, t } from '../i18n';
import type { ScreenId } from '../shell/nav';

interface Props {
  api: ImportsApi;
  session: ImportSession;
  body: CommitBody;
  diffs: SheetDiff[];
  decisions: Record<string, DiffAction>;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  onAnother(): void;
}

/** Zählt die Aktionen: Entscheidung, sonst Standardaktion der Zeile. Kontostände zählen getrennt. */
function tally(diffs: SheetDiff[], decisions: Record<string, DiffAction>) {
  const counts = { added: 0, updated: 0, deleted: 0, ignored: 0, balances: 0 };
  for (const diff of diffs) {
    for (const row of diff.rows) {
      const action = decisions[row.key] ?? row.defaultAction;
      if (action === 'add') counts.added++;
      else if (action === 'take_excel' && row.status !== 'unchanged') counts.updated++;
      else if (action === 'delete') counts.deleted++;
      else if (action === 'ignore') counts.ignored++;
    }
    for (const balance of diff.balances) {
      const action = decisions[balance.key] ?? balance.defaultAction;
      if (balance.status === 'unchanged') continue;
      if (action === 'add' || action === 'take_excel') counts.balances++;
    }
  }
  return counts;
}

export function CommitStep({ api, session, body, diffs, decisions, bookId, onNavigate, onAnother }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CommitResult | null>(null);

  const counts = tally(diffs, decisions);
  const changes = counts.added + counts.updated + counts.deleted + counts.balances;

  async function onCommit() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.commit(session.importId, body);
      try {
        globalThis.localStorage?.setItem(`mosaix.lastImport.${bookId}`, session.fileName);
      } catch {
        // Not persisted: FileStep simply shows no last import.
      }
      setDone(result);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="commit">
        <p className="import-done">{t('import.done')}</p>
        <div className="commit-actions">
          <button type="button" className="btn primary" onClick={() => onNavigate('ledger', diffs[0]?.month ?? '')}>
            {t('import.toLedger')}
          </button>
          <button type="button" className="btn" onClick={onAnother}>
            {t('import.another')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="commit">
      <p>
        {t('import.summary', { a: counts.added, b: counts.updated, c: counts.deleted, d: counts.ignored })}
        {counts.balances > 0 && ` · ${t('import.summary.balances', { n: counts.balances })}`}
      </p>
      <p className="hint">{t('import.commitNote')}</p>
      {error && <p className="import-error" role="alert">{error}</p>}
      <button type="button" className="btn primary" disabled={busy} onClick={() => void onCommit()}>
        {t('import.commit', { n: changes })}
      </button>
    </div>
  );
}
