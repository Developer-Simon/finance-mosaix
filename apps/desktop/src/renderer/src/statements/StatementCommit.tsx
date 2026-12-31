import { useState } from 'react';
import type { AccountChoices, ConfirmationDecisions, StatementCommitResult, StatementPlan } from '@mosaix/core/statements';
import type { DocumentPlan } from '@mosaix/core/documents';
import { errorText, t, type MessageKey } from '../i18n';
import { currentMonth } from '../ledger/shortcuts';
import type { ScreenId } from '../shell/nav';
import type { DocumentCommitBody, StatementsApi } from '../api/statements';
import { CommitCard, CommitDone, type CommitTile } from '../import/CommitSummary';
import { effective, toCommitDecisions, type Decisions } from './rowsModel';
import { toCommitGroups, type DraftGroup } from './groupsModel';

/**
 * Broker-Belege für die Übernahme. `counts` kommt aus der letzten Planabfrage und ist nur gesetzt, wenn der Import
 * Belege enthält; ohne Belege (nur Verknüpfungen zu älteren Vorgängen) bleibt es bei `null` und ohne Kacheln.
 */
export interface DocumentCommit {
  body: DocumentCommitBody;
  counts: DocumentPlan['counts'] | null;
}

/** Zählt, was beim Übernehmen geschieht: neu, verknüpft, übersprungen, Überträge (je Paar eine), Kontostände. Eine Gruppe zählt als eine Buchung. */
function summarize(plan: StatementPlan, decisions: Decisions, groups: readonly DraftGroup[]) {
  const grouped = new Set(groups.flatMap((group) => group.keys));
  const rows = plan.statements.flatMap((s) => s.rows).filter((row) => !grouped.has(row.key)).map((row) => effective(row, decisions[row.key]));
  return {
    created: rows.filter((r) => r.booking === 'new').length + groups.filter((g) => g.booking === 'new').length,
    linked: rows.filter((r) => typeof r.booking === 'object' && r.booking !== null).length
      + groups.filter((g) => typeof g.booking === 'object' && g.booking !== null).length,
    skipped: rows.filter((r) => r.booking === 'skip').length,
    pairs: Math.floor(rows.filter((r) => r.booking !== 'skip' && r.partner !== null).length / 2),
    balances: plan.statements.reduce((sum, s) => sum + s.stands.length, 0),
  };
}

/** Letzter Schritt: Zusammenfassung und Übernahme. Bei Fehler bleiben die Entscheidungen erhalten. */
export function StatementCommit({ api, importId, fileNames, plan, decisions, groups, accounts, confirmations, documents, onBack, onNavigate }: {
  api: StatementsApi;
  importId: string;
  /** Namen der angenommenen Dateien. */
  fileNames: string[];
  plan: StatementPlan;
  decisions: Decisions;
  groups: DraftGroup[];
  accounts: AccountChoices;
  /** Entscheidungen zu den Einlagebestätigungen; fehlt ohne Bestätigungen im Import. */
  confirmations?: ConfirmationDecisions;
  /** Belege und Verknüpfungen; fehlt ohne Belege und ohne Verknüpfungen. */
  documents?: DocumentCommit;
  onBack(): void;
  onNavigate(screen: ScreenId, month: string): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StatementCommitResult | null>(null);
  const summary = summarize(plan, decisions, groups);
  // Ohne Auszüge zählen nur die Festgelder.
  const onlyDeposits = plan.statements.length === 0;
  const depositCount = confirmations === undefined ? 0 : Object.values(confirmations).filter((d) => d.as !== 'skip').length;
  // Kacheln nur mit Belegen im Import; die Zahlen stammen aus dem Plan, die Ergebnisse zeigt die Antwort.
  const docCounts = documents?.counts ?? null;

  async function onCommit() {
    setBusy(true);
    setError(null);
    try {
      // Neue Zeilen schicken Text und Kategorie so, wie sie angezeigt sind. Übertrag ohne eigene Kategorie
      // bleibt leer, der Server setzt dann „Eigene Konten“. Andere Entscheidungen bleiben unverändert.
      // Ohne Gruppen fehlt das Feld „groups“ in der Anfrage, ohne Bestätigungen das Feld „confirmations“.
      const sentGroups = groups.length > 0 ? { groups: toCommitGroups(groups) } : {};
      const sentConfirmations = confirmations === undefined ? {} : { confirmations };
      // Belege gehen mit ihrer Wahl, auch wenn der Import nur Verknüpfungen hat; ohne beides fehlt das Feld.
      const sentDocuments = documents === undefined ? {} : { documents: documents.body };
      setResult(await api.commit(importId, {
        accounts, decisions: toCommitDecisions(plan, decisions), ...sentGroups, ...sentConfirmations, ...sentDocuments,
      }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (result !== null) {
    const needsNote = result.conflicts > 0 || result.needsSplit;
    return (
      <CommitDone
        actions={(needsNote || confirmations !== undefined || docCounts !== null) && (
          <>
            {needsNote && (
              <button type="button" className="btn primary" onClick={() => onNavigate('balances', result.month ?? '')}>
                {t('statements.commit.toBalances')}
              </button>
            )}
            {docCounts !== null && (
              <button type="button" className={needsNote ? 'btn' : 'btn primary'} onClick={() => onNavigate('portfolio', currentMonth())}>
                {t('statements.commit.toPortfolio')}
              </button>
            )}
            {(confirmations !== undefined || result.rates > 0) && (
              <button type="button" className={needsNote || docCounts !== null ? 'btn' : 'btn primary'} onClick={() => onNavigate('deposits', currentMonth())}>
                {t('statements.commit.toDeposits')}
              </button>
            )}
          </>
        )}
      >
        {!onlyDeposits && (
          <p className="commit-sub">
            {t('statements.commit.new')}: {result.created} · {t('statements.commit.linked')}: {result.linked} · {t('statements.commit.skipped')}: {result.skipped} · {t('statements.commit.transfers')}: {result.pairs}
          </p>
        )}
        {confirmations !== undefined && (
          <p className="commit-sub">{t('statements.commit.deposits')}: {result.deposits}</p>
        )}
        {docCounts !== null && (
          <p className="commit-sub">
            {t('statements.commit.trades')}: {result.trades} · {t('statements.commit.prices')}: {result.prices} · {t('statements.commit.rates')}: {result.rates}
          </p>
        )}
        {result.conflicts > 0 && <p className="statement-rejection">{t('statements.commit.conflicts', { n: result.conflicts })}</p>}
        {result.needsSplit && <p className="statement-rejection">{t('statements.commit.needsSplit')}</p>}
      </CommitDone>
    );
  }

  // Die Grundkacheln der Importart stehen auch mit 0 da, alle übrigen nur, wenn es etwas zu zählen gibt.
  const tile = (key: string, tone: string, icon: CommitTile['icon'], value: number, label: MessageKey): CommitTile =>
    ({ key, tone, icon, value, label: t(label) });
  const extra = (...args: Parameters<typeof tile>): CommitTile[] => (args[3] > 0 ? [tile(...args)] : []);
  const documentTile = onlyDeposits && docCounts !== null ? (...args: Parameters<typeof tile>) => [tile(...args)] : extra;
  const tiles: CommitTile[] = [
    ...(onlyDeposits ? [] : [
      tile('created', 'added', 'plus', summary.created, 'statements.commit.new'),
      tile('linked', 'updated', 'edit', summary.linked, 'statements.commit.linked'),
      tile('skipped', 'ignored', 'ban', summary.skipped, 'statements.commit.skipped'),
      ...extra('pairs', 'added', 'split', summary.pairs, 'statements.commit.transfers'),
      ...extra('balances', 'balances', 'bank', summary.balances, 'statements.commit.balances'),
    ]),
    ...extra('deposits', 'added', 'ledger', depositCount, 'statements.commit.deposits'),
    ...(docCounts === null ? [] : [
      ...documentTile('trades', 'added', 'trend', docCounts.trades, 'statements.commit.trades'),
      ...documentTile('prices', 'updated', 'chart', docCounts.prices, 'statements.commit.prices'),
      ...documentTile('rates', 'added', 'coins', docCounts.rates, 'statements.commit.rates'),
    ]),
  ];
  const changes = summary.created + summary.linked + summary.balances + depositCount
    + (docCounts === null ? 0 : docCounts.trades + docCounts.prices + docCounts.rates);
  const [first = '', ...rest] = fileNames;

  return (
    <CommitCard
      source={rest.length === 0 ? first : t('statements.commit.files', { name: first, n: rest.length })}
      tiles={tiles}
      changes={changes}
      busy={busy}
      error={error}
      onBack={onBack}
      onCommit={() => void onCommit()}
    />
  );
}
