import { useState } from 'react';
import type { CommitBody, RowAction, ImportSession, ImportsApi, CommitResult, PortfolioReview, SheetDiff } from '../api/imports';
import { errorText, t } from '../i18n';
import { isLinkAction } from './labels';
import { Icon } from '../shell/icons';
import type { ScreenId } from '../shell/nav';
import { CommitCard, CommitDone, type CommitTile } from './CommitSummary';

interface Props {
  api: ImportsApi;
  session: ImportSession;
  body: CommitBody;
  diffs: SheetDiff[];
  decisions: Record<string, RowAction>;
  /** Depot-Vorschau mit Vorgängen und Kursen; ohne Excel-Depot fehlt sie. */
  portfolio?: PortfolioReview | null;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  onAnother(): void;
  /** Zurück zum vorherigen Schritt; Zuordnung und Entscheidungen bleiben. */
  onBack?(): void;
}

/** Zählt die Aktionen: Entscheidung, sonst Standardaktion der Zeile. Kontostände und Festgelder zählen getrennt. */
function tally(diffs: SheetDiff[], decisions: Record<string, RowAction>) {
  const counts = { added: 0, updated: 0, deleted: 0, ignored: 0, balances: 0, deposits: 0 };
  for (const diff of diffs) {
    for (const row of diff.rows) {
      const action = decisions[row.key] ?? row.defaultAction;
      if (action === 'add') counts.added++;
      else if ((action === 'take_excel' || isLinkAction(action)) && row.status !== 'unchanged') counts.updated++;
      else if (action === 'delete') counts.deleted++;
      else if (action === 'ignore') counts.ignored++;
    }
    for (const balance of diff.balances) {
      const action = decisions[balance.key] ?? balance.defaultAction;
      if (balance.status === 'unchanged') continue;
      if (action === 'add' || action === 'take_excel') counts.balances++;
    }
    for (const deposit of diff.deposits) {
      const action = decisions[deposit.key] ?? deposit.defaultAction;
      if (deposit.status === 'unchanged') continue;
      if (action === 'add' || action === 'take_excel' || action === 'end') counts.deposits++;
    }
  }
  return counts;
}

export function CommitStep({ api, session, body, diffs, decisions, portfolio = null, bookId, onNavigate, onAnother, onBack }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CommitResult | null>(null);

  const counts = tally(diffs, decisions);
  const changes = counts.added + counts.updated + counts.deleted + counts.balances + counts.deposits + (portfolio?.trades ?? 0) + (portfolio?.prices ?? 0);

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
      <CommitDone
        actions={
          <>
            <button type="button" className="btn primary with-icon" onClick={() => onNavigate('ledger', diffs[0]?.month ?? '')}>
              <Icon name="ledger" />{t('import.toLedger')}
            </button>
            <button type="button" className="btn" onClick={onAnother}>
              {t('import.another')}
            </button>
          </>
        }
      >
        <p className="commit-sub">{t('import.summary', { a: counts.added, b: counts.updated, c: counts.deleted, d: counts.ignored })}</p>
      </CommitDone>
    );
  }

  const tiles: CommitTile[] = [
    { key: 'added', icon: 'plus', value: counts.added, label: t('import.tile.added') },
    { key: 'updated', icon: 'edit', value: counts.updated, label: t('import.tile.updated') },
    { key: 'deleted', icon: 'trash', value: counts.deleted, label: t('import.tile.deleted') },
    { key: 'ignored', icon: 'ban', value: counts.ignored, label: t('import.tile.ignored') },
    ...(counts.balances > 0 ? [{ key: 'balances', icon: 'bank' as const, value: counts.balances, label: t('import.tile.balances') }] : []),
    ...(counts.deposits > 0 ? [{ key: 'deposits', icon: 'ledger' as const, value: counts.deposits, label: t('import.tile.deposits') }] : []),
    ...(portfolio && portfolio.trades > 0 ? [{ key: 'trades', icon: 'trend' as const, value: portfolio.trades, label: t('import.tile.trades') }] : []),
    ...(portfolio && portfolio.prices > 0 ? [{ key: 'prices', icon: 'chart' as const, value: portfolio.prices, label: t('import.tile.prices') }] : []),
  ];

  return (
    <CommitCard
      source={session.fileName}
      tiles={tiles}
      changes={changes}
      busy={busy}
      error={error}
      onBack={onBack}
      onCommit={() => void onCommit()}
    />
  );
}
