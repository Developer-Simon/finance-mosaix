import { useCallback, useEffect, useRef, useState } from 'react';
import type { DepositReport } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { DepositsApi } from '../api/deposits';
import type { LedgerApi } from '../api/ledger';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { DepositChart } from './DepositChart';
import { DueHints } from './DueHints';
import { Head } from './Head';
import { Timeline } from './Timeline';
import { useDeposits } from './useDeposits';

/** Die gewählte Zeile; das Seitenblatt folgt in einem späteren Schritt. */
export type Selection = { kind: 'deposit'; id: number } | { kind: 'savings'; id: number } | null;

export interface DepositsScreenProps {
  bookId: string;
  api: DepositsApi;
  ledger: LedgerApi;
  balances: BalancesApi;
  month: string;
  registerActions(actions: { undo(): void; redo(): void } | null): void;
  onOpenImport(): void;
  /** Nach jeder Änderung: der Punkt im Menü wird neu geholt. */
  onChanged(): void;
}

/** Leerer Zustand: ohne Tagesgeldkonten und ohne Festgelder. */
function Empty({ onOpenImport }: { onOpenImport(): void }) {
  return (
    <div className="dep-empty">
      <b>{t('deposits.empty.title')}</b>
      <p>{t('deposits.empty.text')}</p>
      <div className="dep-empty-actions">
        <button type="button" className="btn primary with-icon"><Icon name="plus" />{t('deposits.add')}</button>
        <button type="button" className="btn with-icon" onClick={onOpenImport}><Icon name="import" />{t('deposits.import')}</button>
      </div>
    </div>
  );
}

export function DepositsScreen({ api, ledger, month, registerActions, onOpenImport, onChanged }: DepositsScreenProps) {
  useLocale();
  const { report, error, history, change } = useDeposits(api, ledger, month);
  const [selection, setSelection] = useState<Selection>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  /** Führt einen Schritt aus; nur bei Erfolg wird der Menüpunkt neu geholt. */
  const runChange = useCallback((step: () => Promise<unknown>) => {
    setActionError(null);
    change(step).then(() => onChanged(), (err: unknown) => setActionError(errorText(err)));
  }, [change, onChanged]);

  useEffect(() => {
    registerActions({
      undo: () => runChange(() => ledger.undo()),
      redo: () => runChange(() => ledger.redo()),
    });
    return () => registerActions(null);
  }, [registerActions, runChange, ledger]);

  // Ein Bericht gilt nur für seinen Monat. Beim Monatswechsel bleibt der letzte Bericht gedimmt stehen,
  // bis der neue da ist, so entsteht kein Flackern durch Leeren und Neuaufbauen.
  const current: DepositReport | null = report !== null && report.month === month ? report : null;
  const last = useRef<DepositReport | null>(null);
  if (current !== null) last.current = current;
  const shown = current ?? last.current;
  const stale = current === null && shown !== null;

  // Die Einblend-Animation läuft nur beim ersten Laden der Seite, nicht bei jedem Monat.
  const [intro, setIntro] = useState(true);
  const everShown = shown !== null;
  useEffect(() => {
    if (!everShown) return;
    const timer = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(timer);
  }, [everShown]);

  const message = actionError ?? error;
  const undoBar = (
    <div className="dep-undo">
      <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (Strg+Z)`} disabled={!history.canUndo} onClick={() => runChange(() => ledger.undo())}>
        <Icon name="undo" />
      </button>
      <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (Strg+Umschalt+Z)`} disabled={!history.canRedo} onClick={() => runChange(() => ledger.redo())}>
        <Icon name="redo" />
      </button>
    </div>
  );
  const bar = (
    <div className="dep-bar-top">
      {undoBar}
      <div className="dep-actions">
        <button type="button" className="btn primary with-icon"><Icon name="plus" />{t('deposits.add')}</button>
      </div>
    </div>
  );

  if (shown === null) {
    return (
      <div className="deposits-page">
        <div className="content">
          <div className="dep-stack">
            {bar}
            {message !== null && <p className="dep-alert" role="alert">{message}</p>}
          </div>
        </div>
      </div>
    );
  }

  const empty = shown.savings.length === 0 && shown.deposits.length === 0;
  return (
    <div className="deposits-page" aria-busy={stale || undefined}>
      <div className="content">
        <div className={`dep-stack${intro ? ' dep-intro' : ''}${stale ? ' dep-stale' : ''}`}>
          {bar}
          {message !== null && <p className="dep-alert" role="alert">{message}</p>}
          {empty ? (
            <Empty onOpenImport={onOpenImport} />
          ) : (
            <>
              <Head report={shown} />
              <DueHints report={shown} onCheck={(id) => setSelection({ kind: 'deposit', id })} />
              <Timeline report={shown} selection={selection} onSelect={setSelection} />
              <DepositChart report={shown} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
