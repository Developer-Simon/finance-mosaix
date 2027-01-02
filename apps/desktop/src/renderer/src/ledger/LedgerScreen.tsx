import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { BatchResult, DuplicateChoice, LedgerOp, Transaction } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { errorText, getLocale, t, useLocale } from '../i18n';
import { ListGrid } from './ListGrid';
import { MatrixGrid } from './MatrixGrid';
import { Icon } from '../shell/icons';
import { SplitPanel } from './SplitPanel';
import { RowMenu } from './RowMenu';
import { DuplicateDialog } from './DuplicateDialog';
import { AccountsDialog } from '../accounts/AccountsDialog';
import { menuTargets } from './rowActions';
import { netCents, type Lookups } from './listModel';
import { useLedger } from './useLedger';
import { usePresence } from '../ui/motion';

type View = 'list' | 'matrix';
interface Notice { id: number; text: string }
interface Selection { rows: number[]; amountCents: number | null }
/** Sprung aus dem Assistenten: eine Buchung markieren oder zwei zusammenführen; `n` wirkt je Wert einmal. */
export type LedgerJump =
  | { n: number; kind: 'show'; id: number }
  | { n: number; kind: 'merge'; ids: [number, number] };

const VIEW_KEY = 'mosaix.ledgerView';
const SEARCH_DEBOUNCE_MS = 200;
const NOTICE_MS = 4000;
const NOTICE_EXIT_MS = 150;

function readView(): View {
  try {
    return globalThis.localStorage?.getItem(VIEW_KEY) === 'matrix' ? 'matrix' : 'list';
  } catch {
    return 'list';
  }
}

function writeView(view: View): void {
  try {
    globalThis.localStorage?.setItem(VIEW_KEY, view);
  } catch {
    // Not persisted: the choice only lasts for this session.
  }
}

function monthName(month: string): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-US';
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(year, mon - 1, 1));
}

export function LedgerScreen({ api, bookId, balances, month, onMonthHint, registerActions, jump, onJumped }: {
  api: LedgerApi;
  /** Buch für die gemerkten Hinweise zu Bankkonten. */
  bookId: string;
  /** Erzeugt die Kontostand-API erst beim Öffnen des Dialogs „Konten“. */
  balances(): BalancesApi;
  month: string;
  onMonthHint(month: string): void;
  registerActions?(actions: { undo(): void; redo(): void } | null): void;
  jump?: LedgerJump | null;
  onJumped?(): void;
}) {
  useLocale();
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>(readView);
  const [focusNewRow, setFocusNewRow] = useState(0);
  const [selection, setSelection] = useState<Selection>({ rows: [], amountCents: null });
  const [splitTx, setSplitTx] = useState<Transaction | null>(null);
  // Die Buchung, die nach Zusammenrechnen oder Trennen markiert wird; `n` löst die Markierung erneut aus.
  const [selectTx, setSelectTx] = useState<{ id: number; n: number } | undefined>(undefined);
  const [accountsOpen, setAccountsOpen] = useState(false);
  // Das Menü behält seine Ziele beim Ausblenden; `menuOpen` steuert nur die Sichtbarkeit.
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; targets: Transaction[]; clicked: number | undefined } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Der Dialog behält seine Buchungen beim Ausblenden; `n` beginnt je Öffnen einen neuen Dialog.
  const [duplicate, setDuplicate] = useState<{ n: number; first: Transaction; second: Transaction | null } | null>(null);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [leaving, setLeaving] = useState(false);
  const present = usePresence(notice !== null && !leaving, NOTICE_EXIT_MS, NOTICE_EXIT_MS);
  const noticeId = useRef(0);

  const ledger = useLedger(api, month, q);

  useEffect(() => {
    const timer = setTimeout(() => setQ(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const notify = useCallback((text: string) => {
    noticeId.current += 1;
    setLeaving(false);
    setNotice({ id: noticeId.current, text });
  }, []);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setLeaving(true), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (ledger.error) notify(ledger.error);
  }, [ledger.error, notify]);

  const { undo, redo } = ledger;
  useEffect(() => {
    if (!registerActions) return;
    registerActions({ undo: () => void undo(), redo: () => void redo() });
    return () => registerActions(null);
  }, [registerActions, undo, redo]);

  const lookups: Lookups = useMemo(
    () => ({ accounts: ledger.accounts, categories: ledger.categories, month }),
    [ledger.accounts, ledger.categories, month],
  );
  const defaultAccountId = (ledger.accounts.find((a) => !a.archived) ?? ledger.accounts[0])?.id ?? 0;
  const balance = ledger.transactions.reduce((sum, tx) => sum + netCents(tx), 0);

  const handleOps = useCallback(
    async (ops: LedgerOp[], info: { skipped: number }): Promise<BatchResult | null> => {
      if (info.skipped > 0) notify(t('ledger.pasteSkipped', { n: info.skipped }));
      for (const op of ops) {
        if (op.type !== 'create' && op.type !== 'update') continue;
        const target = op.input.date.slice(0, 7);
        if (target !== month) {
          onMonthHint(target);
          notify(t('ledger.movedTo', { month: monthName(target) }));
          break;
        }
      }
      if (ops.length === 0) return null;
      return ledger.apply(ops);
    },
    [ledger.apply, month, notify, onMonthHint],
  );

  const selectAfter = useCallback((result: BatchResult | null) => {
    const id = result?.updated[0];
    if (id === undefined) return;
    setSelectTx((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }, []);

  const combineRows = useCallback(
    async (txs: Transaction[]) => {
      const result = await ledger.combine(txs.map((tx) => tx.id));
      // Ein offenes Aufteilen-Feld zeigt danach einen alten Stand.
      if (result !== null) setSplitTx(null);
      selectAfter(result);
    },
    [ledger.combine, selectAfter],
  );

  const separateRow = useCallback(
    async (tx: Transaction) => {
      const result = await ledger.separate(tx.id);
      // Ein offenes Aufteilen-Feld zeigt danach einen alten Stand.
      if (result !== null) setSplitTx(null);
      selectAfter(result);
    },
    [ledger.separate, selectAfter],
  );

  // Die angeklickte Buchung steht links, unabhängig von der Reihenfolge der Markierung.
  const openDuplicate = useCallback((txs: Transaction[], clicked: number | undefined) => {
    const first = txs.find((tx) => tx.id === clicked) ?? txs[0];
    if (first === undefined) return;
    setDuplicate((prev) => ({ n: (prev?.n ?? 0) + 1, first, second: txs.find((tx) => tx !== first) ?? null }));
    setDuplicateOpen(true);
  }, []);

  const mergeDuplicate = useCallback(
    async (ids: [number, number], choice: DuplicateChoice, date: string) => {
      const result = await ledger.mergeDuplicate(ids, choice);
      setDuplicateOpen(false);
      // Ein offenes Aufteilen-Feld zeigt danach einen alten Stand.
      setSplitTx(null);
      selectAfter(result);
      const target = date.slice(0, 7);
      if (target !== month) {
        onMonthHint(target);
        notify(t('ledger.movedTo', { month: monthName(target) }));
      }
    },
    [ledger.mergeDuplicate, month, notify, onMonthHint, selectAfter],
  );
  const closeDuplicate = useCallback(() => setDuplicateOpen(false), []);

  // Sprung aus dem Assistenten: Listenansicht und leere Suche, ohne die gemerkte Ansicht zu ändern.
  const handledJump = useRef(0);
  useEffect(() => {
    if (jump === null || jump === undefined || handledJump.current === jump.n) return;
    handledJump.current = jump.n;
    setView('list');
    setQuery('');
    setQ('');
    onJumped?.();
    if (jump.kind === 'show') {
      const id = jump.id;
      setSelectTx((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
      return;
    }
    // Ohne Abbruch beim Aufräumen: die Antwort gehört zum Sprung, auch wenn sich der Elternteil inzwischen ändert.
    api.duplicateCheck(jump.ids).then(
      (preview) => {
        // Die Vorschau liefert immer zwei Seiten, in der Reihenfolge der Ids.
        const [first, second] = preview.sides.map((side) => side.transaction);
        if (first === undefined || second === undefined) return;
        setDuplicate((prev) => ({ n: (prev?.n ?? 0) + 1, first, second }));
        setDuplicateOpen(true);
      },
      (err: unknown) => notify(errorText(err)),
    );
  }, [jump, api, notify, onJumped]);

  const openRowMenu = useCallback(
    (row: number, at: { x: number; y: number }) => {
      // Die Zeile unter dem Zeiger zählt; gehört sie zur Markierung, gilt die ganze Markierung.
      const targets = menuTargets(row, selection.rows, ledger.transactions);
      if (targets.length === 0) return;
      setMenu({ at, targets, clicked: ledger.transactions[row]?.id });
      setMenuOpen(true);
    },
    [selection.rows, ledger.transactions],
  );

  function changeView(next: View) {
    setView(next);
    writeView(next);
  }

  const gridProps = {
    transactions: ledger.transactions,
    lookups,
    defaultAccountId,
    onOps: handleOps,
    onError: notify,
    onSelectionChange: setSelection,
    onOpenSplit: setSplitTx,
    focusNewRow,
  };

  return (
    <div className="ledger-screen">
      <div className="ledger-bar">
        <input
          type="search"
          className="ledger-search"
          placeholder={t('ledger.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="seg ledger-seg" data-value={view === 'matrix' ? '1' : '0'}>
          <span className="thumb" aria-hidden="true" />
          <button type="button" aria-pressed={view === 'list'} onClick={() => changeView('list')}>
            {t('ledger.view.list')}
          </button>
          <button type="button" aria-pressed={view === 'matrix'} onClick={() => changeView('matrix')}>
            {t('ledger.view.matrix')}
          </button>
        </div>
        <button type="button" className="btn with-icon" onClick={() => setFocusNewRow((n) => n + 1)}>
          <Icon name="plus" />{t('ledger.add')}
        </button>
        <button type="button" className="btn with-icon" onClick={() => setAccountsOpen(true)}>
          <Icon name="wallet" />{t('accounts.manage')}
        </button>
        <div className="ledger-undo">
          <button type="button" className="btn icon-only" aria-label={t('ledger.undo')} title={`${t('ledger.undo')} (${t('shortcut.undo')})`} disabled={!ledger.history.canUndo} onClick={() => void undo()}>
            <Icon name="undo" />
          </button>
          <button type="button" className="btn icon-only" aria-label={t('ledger.redo')} title={`${t('ledger.redo')} (${t('shortcut.redo')})`} disabled={!ledger.history.canRedo} onClick={() => void redo()}>
            <Icon name="redo" />
          </button>
        </div>
      </div>

      <div className="ledger-body">
        {view === 'list' ? <ListGrid {...gridProps} onRowMenu={openRowMenu} selectTx={selectTx} /> : <MatrixGrid {...gridProps} />}
        {splitTx !== null && (
          <SplitPanel
            tx={splitTx}
            lookups={lookups}
            searchTransactions={(text) => api.transactions({ q: text })}
            onApply={(op) => {
              void handleOps([op], { skipped: 0 });
              setSplitTx(null);
            }}
            onClose={() => setSplitTx(null)}
          />
        )}
        <RowMenu
          at={menuOpen && menu ? menu.at : null}
          targets={menu?.targets ?? []}
          month={month}
          check={(ids) => api.combineCheck(ids)}
          interestChoice={(id) => api.interestChoice(id)}
          onSplit={(tx) => setSplitTx(tx)}
          onOps={(ops) => void handleOps(ops, { skipped: 0 })}
          onCombine={(txs) => void combineRows(txs)}
          onSeparate={(tx) => void separateRow(tx)}
          onMergeDuplicate={(txs) => openDuplicate(txs, menu?.clicked)}
          onInterest={(id, mark) => void ledger.setInterest(id, mark)}
          onClose={() => setMenuOpen(false)}
        />
      </div>

      <div className="ledger-footer">
        <span>{t('ledger.footer', { n: ledger.transactions.length, amount: formatCents(balance) })}</span>
        {selection.rows.length > 0 && selection.amountCents !== null && (
          <span>{t('ledger.footer.selection', { amount: formatCents(selection.amountCents) })}</span>
        )}
      </div>

      {duplicate !== null && (
        <DuplicateDialog
          key={duplicate.n}
          open={duplicateOpen}
          api={api}
          lookups={lookups}
          first={duplicate.first}
          second={duplicate.second}
          onMerge={mergeDuplicate}
          onClose={closeDuplicate}
        />
      )}

      {accountsOpen && (
        <AccountsDialog
          bookId={bookId}
          ledger={api}
          balances={balances()}
          onClose={() => setAccountsOpen(false)}
          onChanged={() => void ledger.reload()}
        />
      )}

      <div role="status" className="ledger-notice-host">
        {present && notice !== null && (
          <div key={notice.id} className={leaving ? 'ledger-notice leaving' : 'ledger-notice'}>{notice.text}</div>
        )}
      </div>
    </div>
  );
}
