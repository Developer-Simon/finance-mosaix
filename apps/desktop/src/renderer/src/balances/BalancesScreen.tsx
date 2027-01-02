import { useCallback, useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BalanceReport, BankRow } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import type { BalanceSubject } from '../api/assistant';
import { AssistantContext } from '../assistant/AssistantContext';
import { getLocale, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Icon } from '../shell/icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { BalanceCell } from './BalanceCell';
import { pendingHints } from './bankHints';
import { AccountsDialog } from '../accounts/AccountsDialog';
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
export function monthLabel(month: string): string {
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
  if (source === 'statement') return t('balances.source.statement');
  return NO_VALUE;
}

function Hints({ report, onSplit }: { report: BalanceReport; onSplit(): void }) {
  const hints: { key: string; kind: 'jump' | 'correction' | 'split'; text: string }[] = [];
  if (report.needsSplit) {
    hints.push({ key: 'split', kind: 'split', text: t('balances.split.hint') });
  }
  if (report.jump !== null && report.jump.cents !== 0) {
    const amount = formatEuro(Math.abs(report.jump.cents));
    hints.push({
      key: 'jump',
      kind: 'jump',
      text: t(report.jump.cents > 0 ? 'balances.hint.jumpMore' : 'balances.hint.jumpLess', {
        month: monthLabel(report.month),
        amount,
      }),
    });
  }
  for (const pending of report.pending) {
    hints.push({
      key: `c${pending.transactionId}`,
      kind: 'correction',
      text: t('balances.hint.correction', { date: dateLabel(pending.date), amount: formatEuro(pending.cents) }),
    });
  }
  if (hints.length === 0) return null;
  return (
    <ul className="balances-hints">
      {hints.map((hint) => (
        <li key={hint.key} className={hint.kind}>
          <Icon name={hint.kind === 'jump' ? 'info' : 'alert'} />
          <span>{hint.text}</span>
          {hint.kind === 'split' && (
            <button type="button" className="btn" onClick={onSplit}>{t('balances.split.redo')}</button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Pille für eine Differenz: Haken bei 0, sonst Betrag in Warnfarbe; bei unvollständigen Ständen der Fortschritt. */
function DiffPill({ diffCents, recorded, expected }: { diffCents: number | null; recorded: number; expected: number }) {
  if (diffCents === null) {
    const text = recorded < expected ? t('balances.recorded', { n: recorded, m: expected }) : NO_VALUE;
    return <span className="diff-pill pending">{text}</span>;
  }
  if (diffCents === 0) {
    return <span className="diff-pill ok"><Icon name="check" />{formatEuro(0)}</span>;
  }
  return <span className={`diff-pill ${diffCents > 0 ? 'plus' : 'minus'}`}>{formatEuro(diffCents)}</span>;
}

/** Drei Kennzahlen über der Tabelle: Laut Bank, Laut Buchungen, Differenz bzw. Fortschritt. */
function Summary({ report, animate, onAsk }: { report: BalanceReport; animate: boolean; /** Fehlt, wenn der Assistent ausgeblendet ist. */ onAsk?: () => void }) {
  // Beim Betreten zählen die Zahlen von 0 hoch, beim Monatswechsel zum neuen Wert.
  const num = (value: number) => <AnimatedNumber value={value} format={formatEuro} from={animate ? 0 : undefined} />;
  const { total } = report;
  const diff = total.diffCents;
  const share = total.expected === 0 ? 0 : total.recorded / total.expected;
  return (
    <div className="balances-stats">
      <div className="stat">
        <span className="stat-label">{t('balances.col.bank')}</span>
        <strong className="stat-value">{num(total.bankCents)}</strong>
      </div>
      <div className="stat">
        <span className="stat-label">{t('balances.col.booked')}</span>
        <strong className="stat-value">{num(total.bookedCents)}</strong>
      </div>
      <div className={`stat diff ${diff === null ? 'pending' : diff === 0 ? 'ok' : 'off'}`}>
        <span className="stat-label">{t('balances.col.diff')}</span>
        {diff === null ? (
          <>
            <strong className="stat-value">{t('balances.recordedShort', { n: total.recorded, m: total.expected })}</strong>
            <span className="stat-bar" aria-hidden="true"><i style={{ transform: `scaleX(${share})` }} /></span>
          </>
        ) : (
          <div className="stat-row">
            <strong className="stat-value">
              {diff === 0 && <Icon name="check" />}
              {num(diff)}
            </strong>
            {isOpenDiff(diff) && onAsk !== undefined && <AskButton onAsk={onAsk} />}
          </div>
        )}
      </div>
    </div>
  );
}

export interface BalancesScreenProps {
  /** Buch für die gemerkten Hinweise zu Bankkonten. */
  bookId?: string;
  api: BalancesApi;
  ledger: LedgerApi;
  month: string;
  registerActions(actions: { undo(): void; redo(): void } | null): void;
  onOpenLedger(): void;
  onOpenImport(): void;
}

export function BalancesScreen({ bookId = '', api, ledger, month, registerActions, onOpenLedger, onOpenImport }: BalancesScreenProps) {
  useLocale();
  const { report, error, history, setBalance, decideStatement, undo, redo, reload } = useBalances(api, ledger, month);
  // Ohne Assistenten (oder ausgeblendet) fehlt der Knopf „Mit Assistent klären“.
  const askBalance = useContext(AssistantContext)?.askBalance;
  const [dialog, setDialog] = useState<Dialog>(null);
  // Bankkonten mit offenem Hinweis (IBAN oder Institut fehlen, z. B. nach dem Excel-Import): Punkt am Verwalten-Knopf.
  const [hints, setHints] = useState(0);
  const refreshHints = useCallback(() => {
    Promise.resolve()
      .then(() => api.bankAccounts())
      .then((list) => setHints(pendingHints(list, bookId).length))
      .catch(() => setHints(0));
  }, [api, bookId]);
  useEffect(() => {
    refreshHints();
  }, [refreshHints, month]);

  useEffect(() => {
    registerActions({ undo: () => void undo(), redo: () => void redo() });
    return () => registerActions(null);
  }, [registerActions, undo, redo]);

  // Ein Bericht gilt nur für seinen Monat; während des Wechsels bleibt die Fläche leer.
  const current = report !== null && report.month === month ? report : null;
  // Beim Monatswechsel bleibt der letzte Bericht stehen (gedimmt, nicht bedienbar), bis der neue da ist:
  // so entsteht kein Flackern durch Leeren und Neuaufbauen der Seite.
  const last = useRef<BalanceReport | null>(null);
  if (current !== null) last.current = current;
  const shown = current ?? last.current;
  const stale = current === null && shown !== null;

  // Die Einblend-Animation läuft nur beim Öffnen der Seite, nicht bei jedem Monat.
  const [intro, setIntro] = useState(true);
  const everShown = shown !== null;
  useEffect(() => {
    if (!everShown) return;
    const timer = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(timer);
  }, [everShown]);
  const close = () => setDialog(null);
  const changed = () => void reload();

  const undoBar = (
    <div className="balances-undo">
      <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (${t('shortcut.undo')})`} disabled={!history.canUndo} onClick={() => void undo()}>
        <Icon name="undo" />
      </button>
      <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (${t('shortcut.redo')})`} disabled={!history.canRedo} onClick={() => void redo()}>
        <Icon name="redo" />
      </button>
    </div>
  );

  if (shown === null) {
    return (
      <div className="balances intro">
        <div className="balances-bar">{undoBar}</div>
        {error !== null && <p className="hint" role="alert">{error}</p>}
      </div>
    );
  }

  // Fragt zu einer Differenz; accountId null: alle Konten (Summenzeile ohne Kontentrennung).
  const ask = (accountId: number | null, accountName: string | null) => {
    askBalance?.({ month: shown.month, accountId, from: null, accountName }, false);
  };

  const openCorrection = dialog?.kind === 'correction'
    ? shown.groups.find((g) => g.accountId === dialog.accountId)
    : undefined;

  return (
    <div className={`balances${intro ? ' intro' : ''}${stale ? ' stale' : ''}`} aria-busy={stale || undefined}>
      <div className="balances-bar">
        {undoBar}
        <div className="balances-actions">
          {shown.splitMonth === null && shown.canSplit && (
            <button type="button" className="btn with-icon" onClick={() => setDialog({ kind: 'split' })}><Icon name="split" />{t('balances.split.start')}</button>
          )}
          {shown.splitMonth !== null && (
            <button type="button" className="btn with-icon" disabled={!shown.canSplit} onClick={() => setDialog({ kind: 'split' })}><Icon name="split" />{t('balances.split.redo')}</button>
          )}
          <button type="button" className="btn with-icon" onClick={() => setDialog({ kind: 'accounts' })}><Icon name="bank" />{t('accounts.manage')}{hints > 0 && <i className="notify-dot" title={t('balances.accounts.fillIn')} />}</button>
          <button type="button" className="btn with-icon" onClick={onOpenLedger}><Icon name="ledger" />{t('balances.openLedger')}</button>
        </div>
      </div>

      {error !== null && <p className="hint" role="alert">{error}</p>}
      <Hints report={shown} onSplit={() => setDialog({ kind: 'split' })} />
      {shown.total.expected > 0 && <Summary report={shown} animate={intro} onAsk={askBalance && (() => ask(null, null))} />}

      {shown.total.expected === 0 ? (
        <div className="balances-empty">
          <b>{t('balances.empty.title')}</b>
          <p>{t('balances.empty.text')}</p>
          <div className="balances-empty-actions">
            <button type="button" className="btn primary with-icon" onClick={() => setDialog({ kind: 'accounts' })}><Icon name="plus" />{t('balances.accounts.create')}</button>
            <button type="button" className="btn with-icon" onClick={onOpenImport}><Icon name="import" />{t('balances.import')}</button>
          </div>
        </div>
      ) : (
        <div className="balances-card">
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
          {shown.groups.map((group, index) => {
            // Hat ein Konto genau ein Bankkonto, steht es in einer Zeile; sonst als Gruppe mit Unterzeilen.
            const only = group.rows.length === 1 ? group.rows[0] : undefined;
            const reconcile = () => setDialog({ kind: 'correction', accountId: group.accountId });
            if (only !== undefined) {
              return (
                <tbody key={group.accountId} style={{ '--i': Math.min(index, 10) } as CSSProperties}>
                  <tr className="balances-group balances-single">
                    <th scope="rowgroup">
                      {group.name}
                      {only.name.toLowerCase() !== group.name.toLowerCase() && (
                        <small className="balances-bankname">{only.name}</small>
                      )}
                    </th>
                    <td className="num">
                      <BankAmount
                        label={group.name}
                        row={only}
                        onSave={(input) => setBalance(only.bankAccountId, input)}
                        onDecide={(take) => void decideStatement(only.bankAccountId, take)}
                      />
                    </td>
                    <td><SourceBadge source={only.source} /></td>
                    <td className="num">{group.bookedCents === null ? NO_VALUE : formatEuro(group.bookedCents)}</td>
                    <td className="num"><DiffCell group={group} onReconcile={reconcile} onAsk={askBalance && (() => ask(group.accountId, group.name))} /></td>
                  </tr>
                </tbody>
              );
            }
            return (
              <tbody key={group.accountId} style={{ '--i': Math.min(index, 10) } as CSSProperties}>
                <tr className="balances-group">
                  <th scope="rowgroup">{group.name}</th>
                  <td className="num">{formatEuro(group.bankCents)}</td>
                  <td />
                  <td className="num">{group.bookedCents === null ? NO_VALUE : formatEuro(group.bookedCents)}</td>
                  <td className="num"><DiffCell group={group} onReconcile={reconcile} onAsk={askBalance && (() => ask(group.accountId, group.name))} /></td>
                </tr>
                {group.rows.length === 0 && (
                  <tr><td colSpan={5} className="balances-none">{t('balances.noAccount')}</td></tr>
                )}
                {group.rows.map((row) => (
                  <BankRowLine
                    key={row.bankAccountId}
                    row={row}
                    onSave={(input) => setBalance(row.bankAccountId, input)}
                    onDecide={(take) => void decideStatement(row.bankAccountId, take)}
                  />
                ))}
              </tbody>
            );
          })}
          {shown.unassigned.length > 0 && (
            <tbody>
              <tr className="balances-group">
                <th scope="rowgroup" colSpan={5}>{t('balances.unassigned')}</th>
              </tr>
              {shown.unassigned.map((row) => (
                <BankRowLine
                  key={row.bankAccountId}
                  row={row}
                  onSave={(input) => setBalance(row.bankAccountId, input)}
                  onDecide={(take) => void decideStatement(row.bankAccountId, take)}
                />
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
                <DiffPill diffCents={shown.total.diffCents} recorded={shown.total.recorded} expected={shown.total.expected} />
                {!shown.perAccount && askBalance && isOpenDiff(shown.total.diffCents) && (
                  <span className="balances-actions">
                    <AskButton onAsk={() => ask(null, null)} />
                  </span>
                )}
              </td>
            </tr>
          </tfoot>
        </table>
        </div>
      )}

      {dialog?.kind === 'split' && (
        <SplitDialog api={api} month={month} onClose={close} onChanged={changed} />
      )}
      {dialog?.kind === 'accounts' && (
        <AccountsDialog bookId={bookId} ledger={ledger} balances={api} onClose={() => { close(); refreshHints(); }} onChanged={() => { changed(); refreshHints(); }} />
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

/** Quelle des Bankstands als Abzeichen; ohne Quelle leer. */
function SourceBadge({ source }: { source: BankRow['source'] }) {
  if (source === null) return null;
  return <span className={`source-badge ${source}`}>{sourceLabel(source)}</span>;
}

/** Eine Differenz, die weder fehlt (Erfassung unvollständig) noch null ist. */
function isOpenDiff(diffCents: number | null): diffCents is number {
  return diffCents !== null && diffCents !== 0;
}

function AskButton({ onAsk }: { onAsk(): void }) {
  return (
    <button type="button" className="btn with-icon balances-ask" onClick={onAsk}>
      <Icon name="sparkle" />{t('balances.askAssistant')}
    </button>
  );
}

/** Differenzspalte eines Kontos: Pille und, bei offener Differenz, „Abgleichen“ und „Mit Assistent klären“. */
function DiffCell({ group, onReconcile, onAsk }: {
  group: BalanceReport['groups'][number];
  onReconcile(): void;
  /** Fehlt, wenn der Assistent ausgeblendet ist. */
  onAsk?: () => void;
}) {
  const open = isOpenDiff(group.diffCents);
  return (
    <>
      <DiffPill diffCents={group.diffCents} recorded={group.recorded} expected={group.expected} />
      {open && (
        <span className="balances-actions">
          <button type="button" className="btn with-icon balances-reconcile" onClick={onReconcile}>
            <Icon name="wand" />{t('balances.reconcile')}
          </button>
          {onAsk !== undefined && <AskButton onAsk={onAsk} />}
        </span>
      )}
    </>
  );
}

/** Bankbetrag: Zelle zum Eingeben und, bei abweichendem Auszug, die Auszugsauswahl. */
function BankAmount({ label, row, onSave, onDecide }: {
  /** Bezeichnung für die Eingabe, z. B. der Kontoname bei einer Einzelzeile. */
  label: string;
  row: BankRow;
  onSave(input: string): Promise<void>;
  onDecide(take: boolean): void;
}) {
  return (
    <>
      <BalanceCell label={label} cents={row.cents} expression={row.expression} onSave={onSave} />
      {row.statementCents !== null && (
        <div className="balances-statement">
          <span>{t('balances.statement.amount', { amount: formatEuro(row.statementCents) })}</span>
          <button type="button" className="btn" onClick={() => onDecide(true)}>{t('balances.statement.take')}</button>
          <button type="button" className="btn" onClick={() => onDecide(false)}>{t('balances.statement.keep')}</button>
        </div>
      )}
    </>
  );
}

function BankRowLine({ row, onSave, onDecide }: {
  row: BankRow;
  onSave(input: string): Promise<void>;
  onDecide(take: boolean): void;
}) {
  return (
    <tr className="balances-row">
      <td>{row.name}</td>
      <td className="num">
        <BankAmount label={row.name} row={row} onSave={onSave} onDecide={onDecide} />
      </td>
      <td><SourceBadge source={row.source} /></td>
      <td />
      <td />
    </tr>
  );
}
