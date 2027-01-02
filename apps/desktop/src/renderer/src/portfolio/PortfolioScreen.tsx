import { useCallback, useEffect, useRef, useState } from 'react';
import type { PortfolioReport, SecurityDetail, TradeEntry } from '@mosaix/core';
import type { Trade } from '@mosaix/core/portfolio';
import type { LedgerApi } from '../api/ledger';
import type { PortfolioApi } from '../api/portfolio';
import { monthLabel } from '../balances/BalancesScreen';
import { UndoToast } from '../deposits/UndoToast';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { useMonthReport } from '../ui/useMonthReport';
import { ChartCard } from './ChartCard';
import type { Filters, View } from './chartModel';
import { DepotsDialog } from './DepotsDialog';
import { InvestDialog, type InvestAmount } from './InvestDialog';
import type { BalancesApi } from '../api/balances';
import { PositionTable } from './PositionTable';
import { SecuritySheet } from './SecuritySheet';
import { TradeDialog } from './TradeDialog';
import { usePriceQueue } from './usePriceQueue';

/** Bericht mit dem angefragten Monat, damit ein veralteter Bericht erkannt wird. */
export type PortfolioPageReport = PortfolioReport & { today: string; month: string };

export interface PortfolioScreenProps {
  api: PortfolioApi;
  ledger: LedgerApi;
  /** Bankkonten für das Verrechnungskonto im Dialog „Depots“. */
  balances: BalancesApi;
  month: string;
  setMonth(month: string): void;
  registerActions(actions: { undo(): void; redo(): void } | null): void;
  onOpenImport(): void;
  /** Nach jeder Änderung: der Punkt im Menü wird neu geholt. */
  onChanged(): void;
}

/** Laufender Monat als „YYYY-MM“ in der Ortszeit. */
function localMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Heute als „YYYY-MM-DD“ in der Ortszeit; nur bis der Bericht mit dem Datum des Servers da ist. */
function localDay(): string {
  const d = new Date();
  return `${localMonth()}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Leerer Zustand: ohne Monate, also ohne Vorgänge und Bestände. */
function Empty({ onAdd, onOpenImport }: { onAdd(): void; onOpenImport(): void }) {
  return (
    <div className="pf-empty">
      <b>{t('portfolio.empty.title')}</b>
      <p>{t('portfolio.empty.text')}</p>
      <div className="pf-empty-actions">
        <button type="button" className="btn primary with-icon" onClick={onAdd}><Icon name="plus" />{t('portfolio.add')}</button>
        <button type="button" className="btn with-icon" onClick={onOpenImport}><Icon name="import" />{t('portfolio.empty.import')}</button>
      </div>
    </div>
  );
}

export function PortfolioScreen({ api, ledger, balances, month, setMonth, registerActions, onOpenImport, onChanged }: PortfolioScreenProps) {
  useLocale();
  // Nie über den laufenden Monat hinaus fragen: künftige Monate haben noch keine Kurse.
  const todayMonth = localMonth();
  const asked = month > todayMonth ? todayMonth : month;
  const future = month > todayMonth;

  // Der Bericht trägt seinen Monat, damit `useMonthReport` und die Anzeige ihn zuordnen können.
  const loadReport = useCallback(
    (target: string): Promise<PortfolioPageReport> => api.report(target).then((r) => ({ ...r, month: target })),
    [api],
  );
  const { report, error, history, change, historyRef } = useMonthReport(loadReport, ledger, asked);
  const [actionError, setActionError] = useState<string | null>(null);
  // Eine Meldung gehört zum Monat, in dem sie entstand.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    setActionError(null);
    setNotice(null);
    setEditing(null);
  }, [month]);
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  // Der Wertpapierbericht des Dialogs „Invest nachtragen“, nur solange er offen ist.
  const [investing, setInvesting] = useState<SecurityDetail | null>(null);
  // Ansicht und Filter gelten für die Seite, auch wenn der Monat wechselt.
  const [view, setView] = useState<View>('value');
  const [filters, setFilters] = useState<Filters>({ sales: false, dividends: false });
  // Die gewählte Position; das Seitenblatt zeigt sie.
  const [selected, setSelected] = useState<number | null>(null);
  // Der Bearbeiten-Dialog für einen Vorgang aus dem Blatt.
  const [editing, setEditing] = useState<Trade | null>(null);
  // Zählt nach jedem Schritt hoch; das Blatt holt seine Einzelheiten dann neu.
  const [revision, setRevision] = useState(0);
  // Meldung mit „Rückgängig“ nach einem Löschen.
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastId = useRef(0);

  /**
   * Führt einen Schritt aus. Jede Änderung räumt die Meldung weg, auch der Schritt „Rückgängig“.
   * Fehler gehen an den Aufrufer; nur bei Erfolg wird der Menüpunkt neu geholt und das Blatt aufgefrischt.
   * Mit einem Text erscheint die Meldung mit „Rückgängig“.
   */
  const commit = useCallback(async (step: () => Promise<unknown>, text?: string): Promise<void> => {
    setActionError(null);
    setNotice(null);
    setToast(null);
    await change(step);
    setRevision((r) => r + 1);
    if (text !== undefined) {
      toastId.current += 1;
      setToast({ id: toastId.current, text });
    }
    onChanged();
  }, [change, onChanged]);

  // Speichern des Bearbeiten-Dialogs; bei Erfolg schließt er, bei Ablehnung bleibt er offen.
  const saveTrade = useCallback(async (trade: Trade, entry: TradeEntry): Promise<void> => {
    await commit(() => api.updateTrade(trade.id, {
      depot: entry.depot, toDepot: entry.toDepot, date: entry.date, quantity: entry.quantity, amountCents: entry.amountCents,
      feeCents: entry.feeCents, priceMicro: entry.priceMicro, split: entry.split,
    }));
    setEditing(null);
    setNotice(t('portfolio.toast.saved', { kind: t(`portfolio.kind.${entry.kind}`) }));
  }, [api, commit]);

  // Ein neuer Vorgang schließt den Dialog und meldet die Art. Bei Ablehnung bleibt der Dialog offen.
  const addTrade = useCallback(async (entry: TradeEntry): Promise<void> => {
    await commit(() => api.createTrade(entry));
    setAdding(false);
    setNotice(t('portfolio.toast.entered', { kind: t(`portfolio.kind.${entry.kind}`) }));
  }, [api, commit]);

  // Der Dialog holt die Vorgänge des Wertpapiers; ein Fehler steht als Meldung oben.
  const openInvest = useCallback((id: number) => {
    api.detail(id, asked).then(setInvesting, (err: unknown) => setActionError(errorText(err)));
  }, [api, asked]);

  // Speichern schließt den Dialog und meldet das Invest. Bei Ablehnung bleibt der Dialog offen.
  const saveInvest = useCallback(async (id: number, amounts: InvestAmount[]): Promise<void> => {
    await commit(() => api.fillInvest(id, amounts));
    setInvesting(null);
    setNotice(t('portfolio.toast.invest'));
  }, [api, commit]);

  const runChange = useCallback((step: () => Promise<unknown>) => {
    commit(step).catch((err: unknown) => setActionError(errorText(err)));
  }, [commit]);

  // Ohne Schritt im Verlauf tun Knopf, Tastatur und Meldung nichts.
  const undo = useCallback(() => {
    if (!historyRef.current.canUndo) return;
    runChange(() => ledger.undo());
  }, [historyRef, runChange, ledger]);
  const redo = useCallback(() => {
    if (!historyRef.current.canRedo) return;
    runChange(() => ledger.redo());
  }, [historyRef, runChange, ledger]);

  useEffect(() => {
    registerActions({ undo, redo });
    return () => registerActions(null);
  }, [registerActions, undo, redo]);

  // Ein Bericht gilt nur für seinen Monat. Beim Monatswechsel bleibt der letzte Bericht gedimmt stehen,
  // bis der neue da ist, so entsteht kein Flackern durch Leeren und Neuaufbauen.
  const current: PortfolioPageReport | null = report !== null && report.month === asked ? report : null;
  const last = useRef<PortfolioPageReport | null>(null);
  if (current !== null) last.current = current;
  const shown = current ?? last.current;
  const stale = current === null && shown !== null;

  // Kurse speichern nacheinander über dieselbe Aktion wie alle anderen Änderungen; Fehler stehen an der Zeile.
  const savePrice = useCallback(
    (id: number, target: string, input: string): Promise<void> => commit(() => api.setPrice(id, target, input)),
    [api, commit],
  );
  const prices = usePriceQueue(savePrice, shown?.month ?? asked);

  // Die Einblend-Animation läuft nur beim Öffnen der Seite, nicht bei jedem Monat.
  const [intro, setIntro] = useState(true);
  const everShown = shown !== null;
  useEffect(() => {
    if (!everShown) return;
    const timer = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(timer);
  }, [everShown]);

  const message = actionError ?? error;
  // Der Vorgangs-Dialog braucht das heutige Datum; vor dem ersten Bericht nimmt er das der Ortszeit.
  const dialog = (
    <>
      {adding ? (
        <TradeDialog
          api={api}
          mode="create"
          month={month}
          today={shown?.today ?? localDay()}
          onSubmit={addTrade}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {editing !== null ? (
        <TradeDialog
          api={api}
          mode="edit"
          trade={editing}
          month={month}
          today={shown?.today ?? localDay()}
          onSubmit={(entry) => saveTrade(editing, entry)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {managing ? <DepotsDialog api={api} balances={balances} commit={commit} onClose={() => setManaging(false)} /> : null}
      {investing !== null ? (
        <InvestDialog
          detail={investing}
          onSubmit={(amounts) => saveInvest(investing.security.id, amounts)}
          onClose={() => setInvesting(null)}
        />
      ) : null}
    </>
  );
  const bar = (
    <div className="pf-bar-top">
      <div className="pf-undo">
        <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (${t('shortcut.undo')})`} disabled={!history.canUndo} onClick={undo}>
          <Icon name="undo" />
        </button>
        <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (${t('shortcut.redo')})`} disabled={!history.canRedo} onClick={redo}>
          <Icon name="redo" />
        </button>
      </div>
      <div className="pf-actions">
        <button type="button" className="btn with-icon" onClick={() => setManaging(true)}><Icon name="depot" />{t('portfolio.depots.manage')}</button>
        <button type="button" className="btn with-icon" onClick={onOpenImport}><Icon name="import" />{t('portfolio.empty.import')}</button>
        <button type="button" className="btn primary with-icon" onClick={() => setAdding(true)}><Icon name="plus" />{t('portfolio.add')}</button>
      </div>
    </div>
  );

  if (shown === null) {
    return (
      <div className="portfolio-page">
        <div className="content">
          <div className="pf-stack">
            {bar}
            {message !== null && <p className="pf-alert" role="alert">{message}</p>}
          </div>
        </div>
        {dialog}
      </div>
    );
  }

  // Leer heißt: keine Monate. Vor dem ersten Monat gibt es nur einen Hinweis mit Sprung.
  const empty = shown.months.length === 0;
  const first = shown.months[0]?.month;
  const before = first !== undefined && month < first;
  return (
    <div className="portfolio-page" aria-busy={stale || undefined}>
      <div className="content">
        <div className={`pf-stack${intro ? ' intro' : ''}${stale ? ' pf-stale' : ''}`}>
          {bar}
          {message !== null && <p className="pf-alert" role="alert">{message}</p>}
          {notice !== null && <p className="pf-notice" role="status">{notice}</p>}
          {future && (
            <p className="pf-future" role="status"><Icon name="alert" />{t('portfolio.future', { month: monthLabel(asked) })}</p>
          )}
          {empty ? (
            <Empty onAdd={() => setAdding(true)} onOpenImport={onOpenImport} />
          ) : before && first !== undefined ? (
            <div className="pf-before">
              <p>{t('portfolio.before', { month: monthLabel(first) })}</p>
              <button type="button" className="btn" onClick={() => setMonth(first)}>{t('portfolio.before.go')}</button>
            </div>
          ) : (
            <ChartCard
              report={shown}
              month={asked}
              view={view}
              onView={setView}
              filters={filters}
              onFilters={setFilters}
              onPick={setMonth}
            />
          )}
          {!empty && !before && shown !== null && (
            <PositionTable
              report={shown}
              view={view}
              filters={filters}
              selected={selected}
              pending={prices.pending}
              errors={prices.errors}
              onSelect={setSelected}
              onPrice={(id, input, target) => prices.enqueue(id, target, input)}
              onInvest={openInvest}
            />
          )}
        </div>
      </div>
      <SecuritySheet
        selected={selected}
        api={api}
        month={asked}
        revision={revision}
        commit={commit}
        onClose={() => setSelected(null)}
        onSelect={setSelected}
        onTrade={(state) => setEditing(state.trade)}
        onInvest={openInvest}
      />
      <UndoToast toast={toast} onUndo={undo} onDismiss={() => setToast(null)} />
      {dialog}
    </div>
  );
}
