import { useEffect, useState } from 'react';
import type { BalanceGroup, BalanceReport, BankRow } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { getLocale, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Icon } from '../shell/icons';
import { BalanceCell } from './BalanceCell';
import { BankAccountsDialog } from './BankAccountsDialog';
import { CorrectionDialog } from './CorrectionDialog';
import { SplitDialog } from './SplitDialog';
import { useBalances } from './useBalances';

const NO_VALUE = '–';

type Dialog =
  | { kind: 'split' }
  | { kind: 'accounts' }
  | { kind: 'correction'; accountId: number }
  | null;

/** „2026-06“ → „Juni 2026“ in der aktiven Sprache. */
function monthLabel(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, index - 1, 1)));
}

/** „2026-05-31“ → „31.05.2026“ (de) bzw. „05/31/2026“ (en). */
function dateLabel(date: string): string {
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function sourceLabel(source: BankRow['source']): string {
  if (source === 'excel') return t('balances.source.excel');
  if (source === 'manual') return t('balances.source.manual');
  return NO_VALUE;
}

/** Differenzspalte einer Gruppe: vor vollständigem Stand „n von m erfasst“, sonst der Betrag. */
function differenceText(group: BalanceGroup): string {
  if (group.diffCents !== null) return formatEuro(group.diffCents);
  if (group.recorded < group.expected) {
    return t('balances.recorded', { n: group.recorded, m: group.expected });
  }
  return NO_VALUE;
}

function Hints({ report }: { report: BalanceReport }) {
  const hints: string[] = [];
  if (report.jump !== null && report.jump.cents !== 0) {
    const amount = formatEuro(Math.abs(report.jump.cents));
    hints.push(t(report.jump.cents > 0 ? 'balances.hint.jumpMore' : 'balances.hint.jumpLess', {
      month: monthLabel(report.month),
      amount,
    }));
  }
  for (const pending of report.pending) {
    hints.push(t('balances.hint.correction', { date: dateLabel(pending.date), amount: formatEuro(pending.cents) }));
  }
  if (hints.length === 0) return null;
  return (
    <ul className="balances-hints">
      {hints.map((hint) => <li key={hint}>{hint}</li>)}
    </ul>
  );
}

export interface BalancesScreenProps {
  api: BalancesApi;
  ledger: LedgerApi;
  month: string;
  registerActions(actions: { undo(): void; redo(): void } | null): void;
  onOpenLedger(): void;
}

export function BalancesScreen({ api, ledger, month, registerActions, onOpenLedger }: BalancesScreenProps) {
  useLocale();
  const { report, error, history, setBalance, undo, redo, reload } = useBalances(api, ledger, month);
  const [dialog, setDialog] = useState<Dialog>(null);

  useEffect(() => {
    registerActions({ undo: () => void undo(), redo: () => void redo() });
    return () => registerActions(null);
  }, [registerActions, undo, redo]);

  // Ein Bericht gilt nur für seinen Monat; während des Wechsels bleibt die Fläche leer.
  const shown = report !== null && report.month === month ? report : null;
  const close = () => setDialog(null);
  const changed = () => void reload();

  const undoBar = (
    <div className="balances-undo">
      <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (Strg+Z)`} disabled={!history.canUndo} onClick={() => void undo()}>
        <Icon name="undo" />
      </button>
      <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (Strg+Umschalt+Z)`} disabled={!history.canRedo} onClick={() => void redo()}>
        <Icon name="redo" />
      </button>
    </div>
  );

  if (shown === null) {
    return (
      <div className="balances">
        <div className="balances-bar">{undoBar}</div>
        {error !== null && <p className="hint" role="alert">{error}</p>}
      </div>
    );
  }

  const openCorrection = dialog?.kind === 'correction'
    ? shown.groups.find((g) => g.accountId === dialog.accountId)
    : undefined;

  return (
    <div className="balances">
      <div className="balances-bar">
        {undoBar}
        <div className="balances-actions">
          {shown.splitMonth === null && shown.canSplit && (
            <button type="button" className="btn" onClick={() => setDialog({ kind: 'split' })}>{t('balances.split.start')}</button>
          )}
          {shown.splitMonth !== null && (
            <button type="button" className="btn" disabled={!shown.canSplit} onClick={() => setDialog({ kind: 'split' })}>{t('balances.split.redo')}</button>
          )}
          <button type="button" className="btn" onClick={() => setDialog({ kind: 'accounts' })}>{t('balances.accounts.manage')}</button>
          <button type="button" className="btn" onClick={onOpenLedger}>{t('balances.openLedger')}</button>
        </div>
      </div>

      {error !== null && <p className="hint" role="alert">{error}</p>}
      <Hints report={shown} />

      {shown.total.expected === 0 ? (
        <div className="balances-empty">
          <p>{t('balances.empty')}</p>
          <button type="button" className="btn" onClick={() => setDialog({ kind: 'accounts' })}>{t('balances.accounts.create')}</button>
        </div>
      ) : (
        <table className="balances-table">
          <thead>
            <tr>
              <th scope="col">{t('balances.col.account')}</th>
              <th scope="col" className="num">{t('balances.col.bank')}</th>
              <th scope="col">{t('balances.col.source')}</th>
              <th scope="col" className="num">{t('balances.col.booked')}</th>
              <th scope="col" className="num">{t('balances.col.diff')}</th>
            </tr>
          </thead>
          {shown.groups.map((group) => (
            <tbody key={group.accountId}>
              <tr className="balances-group">
                <th scope="rowgroup">{group.name}</th>
                <td className="num">{formatEuro(group.bankCents)}</td>
                <td />
                <td className="num">{group.bookedCents === null ? NO_VALUE : formatEuro(group.bookedCents)}</td>
                <td className="num">
                  {differenceText(group)}
                  {group.diffCents !== null && group.diffCents !== 0 && (
                    <button type="button" className="btn balances-reconcile" onClick={() => setDialog({ kind: 'correction', accountId: group.accountId })}>
                      {t('balances.reconcile')}
                    </button>
                  )}
                </td>
              </tr>
              {group.rows.length === 0 && (
                <tr><td colSpan={5} className="balances-none">{t('balances.noAccount')}</td></tr>
              )}
              {group.rows.map((row) => (
                <BankRowLine key={row.bankAccountId} row={row} onSave={(input) => setBalance(row.bankAccountId, input)} />
              ))}
            </tbody>
          ))}
          {shown.unassigned.length > 0 && (
            <tbody>
              <tr className="balances-group">
                <th scope="rowgroup" colSpan={5}>{t('balances.unassigned')}</th>
              </tr>
              {shown.unassigned.map((row) => (
                <BankRowLine key={row.bankAccountId} row={row} onSave={(input) => setBalance(row.bankAccountId, input)} />
              ))}
            </tbody>
          )}
          <tfoot>
            <tr>
              <th scope="row">{t('balances.total')}</th>
              <td className="num">{formatEuro(shown.total.bankCents)}</td>
              <td />
              <td className="num">{formatEuro(shown.total.bookedCents)}</td>
              <td className="num">
                {shown.total.diffCents !== null
                  ? formatEuro(shown.total.diffCents)
                  : t('balances.recorded', { n: shown.total.recorded, m: shown.total.expected })}
              </td>
            </tr>
          </tfoot>
        </table>
      )}

      {dialog?.kind === 'split' && (
        <SplitDialog api={api} month={month} onClose={close} onChanged={changed} />
      )}
      {dialog?.kind === 'accounts' && (
        <BankAccountsDialog api={api} ledger={ledger} onClose={close} onChanged={changed} />
      )}
      {openCorrection !== undefined && (
        <CorrectionDialog
          api={api}
          ledger={ledger}
          month={month}
          group={openCorrection}
          correctionCategoryId={shown.correctionCategoryId}
          onClose={close}
          onChanged={changed}
        />
      )}
    </div>
  );
}

function BankRowLine({ row, onSave }: { row: BankRow; onSave(input: string): Promise<void> }) {
  return (
    <tr className="balances-row">
      <td>{row.name}</td>
      <td className="num">
        <BalanceCell label={row.name} cents={row.cents} expression={row.expression} onSave={onSave} />
      </td>
      <td>{sourceLabel(row.source)}</td>
      <td />
      <td />
    </tr>
  );
}
