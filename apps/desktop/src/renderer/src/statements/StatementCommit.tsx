import { useState } from 'react';
import type { AccountChoices, StatementCommitResult, StatementPlan } from '@mosaix/core/statements';
import { errorText, t } from '../i18n';
import type { ScreenId } from '../shell/nav';
import type { StatementsApi } from '../api/statements';
import { effective, toCommitDecisions, type Decisions } from './rowsModel';
import { toCommitGroups, type DraftGroup } from './groupsModel';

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
export function StatementCommit({ api, importId, plan, decisions, groups, accounts, onBack, onNavigate }: {
  api: StatementsApi;
  importId: string;
  plan: StatementPlan;
  decisions: Decisions;
  groups: DraftGroup[];
  accounts: AccountChoices;
  onBack(): void;
  onNavigate(screen: ScreenId, month: string): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StatementCommitResult | null>(null);
  const summary = summarize(plan, decisions, groups);

  async function onCommit() {
    setBusy(true);
    setError(null);
    try {
      // Neue Zeilen schicken Text und Kategorie so, wie sie angezeigt sind. Übertrag ohne eigene Kategorie
      // bleibt leer, der Server setzt dann „Eigene Konten“. Andere Entscheidungen bleiben unverändert.
      // Ohne Gruppen fehlt das Feld „groups“ in der Anfrage.
      const sentGroups = groups.length > 0 ? { groups: toCommitGroups(groups) } : {};
      setResult(await api.commit(importId, { accounts, decisions: toCommitDecisions(plan, decisions), ...sentGroups }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (result !== null) {
    const needsNote = result.conflicts > 0 || result.needsSplit;
    return (
      <div className="statement-commit">
        <p className="import-done">{t('statements.commit.done')}</p>
        <p className="statement-period">
          {t('statements.commit.new')}: {result.created} · {t('statements.commit.linked')}: {result.linked} · {t('statements.commit.skipped')}: {result.skipped} · {t('statements.commit.transfers')}: {result.pairs}
        </p>
        {result.conflicts > 0 && <p className="statement-rejection">{t('statements.commit.conflicts', { n: result.conflicts })}</p>}
        {result.needsSplit && <p className="statement-rejection">{t('statements.commit.needsSplit')}</p>}
        {needsNote && (
          <div className="statement-actions">
            <button type="button" className="btn primary" onClick={() => onNavigate('balances', result.month ?? '')}>
              {t('statements.commit.toBalances')}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="statement-commit">
      <h3>{t('statements.commit.title')}</h3>
      <ul className="commit-tiles" aria-label={t('statements.commit.title')}>
        <li className="tile added"><strong>{summary.created}</strong><span>{t('statements.commit.new')}</span></li>
        <li className="tile updated"><strong>{summary.linked}</strong><span>{t('statements.commit.linked')}</span></li>
        <li className="tile ignored"><strong>{summary.skipped}</strong><span>{t('statements.commit.skipped')}</span></li>
        <li className="tile added"><strong>{summary.pairs}</strong><span>{t('statements.commit.transfers')}</span></li>
        <li className="tile balances"><strong>{summary.balances}</strong><span>{t('statements.commit.balances')}</span></li>
      </ul>
      {error && <p className="import-error" role="alert">{error}</p>}
      <div className="statement-actions">
        <button type="button" className="btn" disabled={busy} onClick={onBack}>{t('import.back')}</button>
        <button type="button" className="btn primary commit-go" disabled={busy} onClick={() => void onCommit()}>
          {busy ? t('statements.commit.loading') : t('statements.commit.go')}
        </button>
      </div>
    </div>
  );
}
