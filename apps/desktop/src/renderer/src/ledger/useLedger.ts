import { useCallback, useEffect, useRef, useState } from 'react';
import type { Account, BatchResult, CategoryNode, DuplicateChoice, InterestMark, LedgerOp, Transaction } from '@mosaix/core';
import type { HistoryState, LedgerApi } from '../api/ledger';
import { errorText, t } from '../i18n';

export interface LedgerState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  accounts: Account[];
  categories: CategoryNode[];
  transactions: Transaction[];
  history: HistoryState;
}

const EMPTY_HISTORY: HistoryState = { canUndo: false, canRedo: false };

export function useLedger(api: LedgerApi, month: string, q: string) {
  const [state, setState] = useState<LedgerState>({
    status: 'loading',
    error: null,
    accounts: [],
    categories: [],
    transactions: [],
    history: EMPTY_HISTORY,
  });
  // Only the latest transaction request may write; earlier ones (other month, older query) are dropped.
  const seq = useRef(0);

  const reloadMeta = useCallback(async (): Promise<void> => {
    try {
      const [accounts, categories, history] = await Promise.all([api.accounts(), api.categories(), api.history()]);
      setState((s) => ({ ...s, accounts, categories, history }));
    } catch (err) {
      setState((s) => ({ ...s, error: errorText(err) }));
    }
  }, [api]);

  const loadTransactions = useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    try {
      const transactions = await api.transactions({ month, q });
      if (mine !== seq.current) return;
      setState((s) => ({ ...s, status: 'ready', transactions }));
    } catch (err) {
      if (mine !== seq.current) return;
      setState((s) => ({
        ...s,
        status: 'error',
        error: t('ledger.error.load', { message: err instanceof Error ? err.message : '' }),
      }));
    }
  }, [api, month, q]);

  // Accounts, categories and history load with the first month; a month or query change reloads only the bookings.
  useEffect(() => {
    void Promise.all([reloadMeta(), loadTransactions()]);
  }, [reloadMeta, loadTransactions]);

  // Schreibt über `step`: Fehler landen im Fehlerstand, danach werden die Buchungen neu geladen.
  const change = useCallback(
    async (step: () => Promise<BatchResult & HistoryState>): Promise<BatchResult | null> => {
      let result: BatchResult | null = null;
      try {
        const res = await step();
        result = res;
        setState((s) => ({ ...s, error: null, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
      } catch (err) {
        setState((s) => ({ ...s, error: errorText(err) }));
      }
      await loadTransactions();
      return result;
    },
    [loadTransactions],
  );

  const apply = useCallback((ops: LedgerOp[]) => change(() => api.batch(ops)), [api, change]);
  const combine = useCallback((ids: number[]) => change(() => api.combine(ids)), [api, change]);
  const separate = useCallback((id: number) => change(() => api.separate(id)), [api, change]);
  // Anders als `change` wirft dieser Schritt: der offene Dialog zeigt den Fehler selbst.
  const mergeDuplicate = useCallback(async (ids: [number, number], choice: DuplicateChoice): Promise<BatchResult> => {
    try {
      const res = await api.mergeDuplicate(ids, choice);
      setState((s) => ({ ...s, error: null, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
      return res;
    } finally {
      await loadTransactions();
    }
  }, [api, loadTransactions]);
  // Zinszuordnung: ein Schritt im Verlauf, danach die Buchungen neu laden.
  const setInterest = useCallback(async (transactionId: number, mark: InterestMark): Promise<void> => {
    try {
      const res = await api.setInterest(transactionId, mark);
      setState((s) => ({ ...s, error: null, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
    } catch (err) {
      setState((s) => ({ ...s, error: errorText(err) }));
    }
    await loadTransactions();
  }, [api, loadTransactions]);

  const runHistory = useCallback(
    async (step: () => Promise<BatchResult & HistoryState>): Promise<void> => {
      try {
        const res = await step();
        setState((s) => ({ ...s, error: null, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
      } catch (err) {
        setState((s) => ({ ...s, error: errorText(err) }));
      }
      await Promise.all([reloadMeta(), loadTransactions()]);
    },
    [reloadMeta, loadTransactions],
  );

  const undo = useCallback(() => runHistory(() => api.undo()), [api, runHistory]);
  const redo = useCallback(() => runHistory(() => api.redo()), [api, runHistory]);

  const reload = useCallback(() => Promise.all([reloadMeta(), loadTransactions()]).then(() => undefined), [reloadMeta, loadTransactions]);

  return { ...state, apply, combine, separate, mergeDuplicate, setInterest, undo, redo, reloadMeta, reload };
}
