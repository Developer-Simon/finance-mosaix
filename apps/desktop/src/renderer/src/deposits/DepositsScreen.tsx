import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, Deposit, DepositReport, DepositTerms } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { DepositsApi } from '../api/deposits';
import type { LedgerApi } from '../api/ledger';
import { AccountsDialog } from '../accounts/AccountsDialog';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { DepositChart } from './DepositChart';
import { DepositDialog } from './DepositDialog';
import { DepositSheet } from './DepositSheet';
import { DueHints } from './DueHints';
import { Head } from './Head';
import { SavingsSheet } from './SavingsSheet';
import { type DepositForm, emptyForm, formOf } from './formModel';
import { Timeline } from './Timeline';
import { UndoToast } from './UndoToast';
import { useDeposits } from './useDeposits';

/** Die gewählte Zeile; ein Festgeld öffnet das Seitenblatt. */
export type Selection = { kind: 'deposit'; id: number } | { kind: 'savings'; id: number } | null;

interface DialogState {
  mode: 'create' | 'edit';
  initial: DepositForm;
  deposit?: Deposit;
  /** Zählt die Öffnungen, damit ein erneutes Öffnen die Felder neu füllt. */
  seq: number;
}

interface Toast { id: number; text: string }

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

/** Heute als „YYYY-MM-DD“ in der Ortszeit, für ein neues Formular ohne Bericht. */
function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Leerer Zustand: ohne Tagesgeldkonten und ohne Festgelder. */
function Empty({ onAdd, onOpenImport }: { onAdd(): void; onOpenImport(): void }) {
  return (
    <div className="dep-empty">
      <b>{t('deposits.empty.title')}</b>
      <p>{t('deposits.empty.text')}</p>
      <div className="dep-empty-actions">
        <button type="button" className="btn primary with-icon" onClick={onAdd}><Icon name="plus" />{t('deposits.add')}</button>
        <button type="button" className="btn with-icon" onClick={onOpenImport}><Icon name="import" />{t('deposits.import')}</button>
      </div>
    </div>
  );
}

export function DepositsScreen({ bookId, api, ledger, balances, month, registerActions, onOpenImport, onChanged }: DepositsScreenProps) {
  useLocale();
  const { report, error, history, change, revision, historyRef } = useDeposits(api, ledger, month);
  const [selection, setSelection] = useState<Selection>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Eine Meldung gehört zum Monat, in dem sie entstand.
  useEffect(() => {
    setActionError(null);
  }, [month]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastSeq = useRef(0);
  const [accountsOpen, setAccountsOpen] = useState(false);
  // Die Konten holt der Bildschirm einmal; nach dem Dialog „Konten“ wieder.
  const [accounts, setAccounts] = useState<Account[]>([]);
  const loadAccounts = useCallback(() => {
    ledger.accounts().then(setAccounts).catch(() => undefined);
  }, [ledger]);
  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);
  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);

  const notify = useCallback((text: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, text });
  }, []);

  /**
   * Führt einen Schritt aus. Jede Änderung räumt die Meldung weg, auch der Schritt „Rückgängig“.
   * Fehler gehen an den Aufrufer; nur bei Erfolg wird der Menüpunkt neu geholt.
   */
  const commit = useCallback(async (step: () => Promise<unknown>, text?: string): Promise<void> => {
    setActionError(null);
    setToast(null);
    await change(step);
    if (text !== undefined) notify(text);
    onChanged();
  }, [change, notify, onChanged]);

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

  const today = shown?.today ?? localToday();
  const openDialog = (initial?: DepositForm, deposit?: Deposit) => {
    setDialog((d) => ({
      mode: deposit ? 'edit' : 'create',
      initial: initial ?? (deposit ? formOf(deposit) : emptyForm(today)),
      deposit,
      seq: (d?.seq ?? 0) + 1,
    }));
  };

  /** Speichert das Fenster: wirft bei Ablehnung, dann bleibt es offen. */
  const submitDialog = async (value: { name: string; terms: DepositTerms | null }) => {
    if (dialog === null) return;
    const { terms } = value;
    if (dialog.mode === 'create') {
      // Anlegen verlangt Vertragsdaten: allowNoTerms ist dann aus, der Dialog schickt also nie null.
      if (terms === null) throw new Error('deposit terms are required for a new deposit');
      await commit(() => api.create({ name: value.name, terms }), t('deposits.toast.created'));
    } else if (dialog.deposit !== undefined) {
      const { deposit } = dialog;
      await commit(() => api.update(deposit.id, { name: value.name, terms, closedOn: deposit.closedOn }), t('deposits.toast.saved'));
    }
    setDialog(null);
  };

  const message = actionError ?? error;
  const undoBar = (
    <div className="dep-undo">
      <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (${t('shortcut.undo')})`} disabled={!history.canUndo} onClick={undo}>
        <Icon name="undo" />
      </button>
      <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (${t('shortcut.redo')})`} disabled={!history.canRedo} onClick={redo}>
        <Icon name="redo" />
      </button>
    </div>
  );
  const bar = (
    <div className="dep-bar-top">
      {undoBar}
      <div className="dep-actions">
        <button type="button" className="btn primary with-icon" onClick={() => openDialog()}><Icon name="plus" />{t('deposits.add')}</button>
      </div>
    </div>
  );

  const dialogNode = dialog !== null && (
    <DepositDialog
      key={dialog.seq}
      mode={dialog.mode}
      initial={dialog.initial}
      allowNoTerms={dialog.deposit !== undefined && dialog.deposit.terms === null}
      onSubmit={submitDialog}
      onClose={() => setDialog(null)}
    />
  );
  const toastNode = (
    <UndoToast toast={toast} onUndo={undo} onDismiss={() => setToast(null)} />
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
        {toastNode}
        {dialogNode}
      </div>
    );
  }

  // Leer nur ohne Tagesgeldkonto und ohne Festgeld im Buch; frühere Monate zeigen beendete Festgelder.
  const empty = shown.savings.length === 0 && shown.names.length === 0;
  return (
    <div className="deposits-page" aria-busy={stale || undefined}>
      <div className="content">
        <div className={`dep-stack${intro ? ' dep-intro' : ''}${stale ? ' dep-stale' : ''}`}>
          {bar}
          {message !== null && <p className="dep-alert" role="alert">{message}</p>}
          {empty ? (
            <Empty onAdd={() => openDialog()} onOpenImport={onOpenImport} />
          ) : (
            <>
              <Head report={shown} />
              <DueHints report={shown} onCheck={(id) => setSelection({ kind: 'deposit', id })} />
              <Timeline
                report={shown}
                selection={selection}
                onSelect={(s) => setSelection((cur) => (cur !== null && s !== null && cur.kind === s.kind && cur.id === s.id ? null : s))}
              />
              <DepositChart report={shown} />
            </>
          )}
        </div>
      </div>
      <DepositSheet
        selected={selection?.kind === 'deposit' ? selection.id : null}
        api={api}
        month={month}
        today={shown.today}
        revision={revision}
        names={shown.names}
        accountNames={accountNames}
        deposits={shown.deposits.map((r) => ({ id: r.deposit.id, name: r.deposit.name }))}
        accounts={accounts}
        onClose={() => setSelection((cur) => (cur?.kind === 'deposit' ? null : cur))}
        commit={commit}
        loadCategories={() => ledger.categories()}
        onConverted={(id) => setSelection({ kind: 'savings', id })}
        onEdit={(deposit) => openDialog(undefined, deposit)}
        onRenew={(initial) => openDialog(initial)}
      />
      <SavingsSheet
        selected={selection?.kind === 'savings' ? selection.id : null}
        api={api}
        month={month}
        revision={revision}
        onClose={() => setSelection((cur) => (cur?.kind === 'savings' ? null : cur))}
        onAccounts={() => setAccountsOpen(true)}
        commit={commit}
        onConverted={(id) => setSelection({ kind: 'deposit', id })}
      />
      {toastNode}
      {dialogNode}
      {accountsOpen && (
        <AccountsDialog
          bookId={bookId}
          ledger={ledger}
          balances={balances}
          onClose={() => {
            // Nach dem Dialog: Konten neu holen, Bericht und Blatt laden neu.
            setAccountsOpen(false);
            loadAccounts();
            commit(async () => undefined).catch((err: unknown) => setActionError(errorText(err)));
          }}
          onChanged={loadAccounts}
        />
      )}
    </div>
  );
}
