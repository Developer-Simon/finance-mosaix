import { useCallback, useEffect, useRef, useState } from 'react';
import type { BalanceReport } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { HistoryState, LedgerApi } from '../api/ledger';
import { errorText } from '../i18n';

export interface BalancesState {
  /** Bericht des zuletzt angefragten Monats; null, solange der erste Bericht fehlt. */
  report: BalanceReport | null;
  error: string | null;
  history: HistoryState;
}

const NO_HISTORY: HistoryState = { canUndo: false, canRedo: false };

/**
 * Lädt den Kontostandsbericht. Jede Anfrage bekommt eine Nummer; eine Antwort zählt nur,
 * wenn sie die jüngste ist. So verwirft ein Monatswechsel die späte Antwort des alten Monats.
 */
export function useBalances(api: BalancesApi, ledger: LedgerApi, month: string) {
  const [state, setState] = useState<BalancesState>({ report: null, error: null, history: NO_HISTORY });
  const latest = useRef(0);

  const load = useCallback(async (target: string): Promise<void> => {
    const mine = ++latest.current;
    try {
      const report = await api.report(target);
      if (mine !== latest.current) return;
      setState((s) => ({ ...s, report, error: null }));
    } catch (err) {
      if (mine !== latest.current) return;
      setState((s) => ({ ...s, error: errorText(err) }));
    }
  }, [api]);

  useEffect(() => {
    void load(month);
  }, [load, month]);

  /** Holt den Verlauf (Rückgängig/Wiederholen) neu; Fehler bleiben hier unsichtbar. */
  const loadHistory = useCallback(async (): Promise<void> => {
    try {
      const history = await ledger.history();
      setState((s) => ({ ...s, history }));
    } catch {
      // Ohne Verlauf bleiben die Knöpfe deaktiviert.
    }
  }, [ledger]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  /** Setzt einen Stand. Fehler gehen an den Aufrufer, damit die Zelle sie zeigt und offen bleibt. */
  const setBalance = useCallback(async (bankAccountId: number, input: string): Promise<void> => {
    const history = await api.setBalance(month, bankAccountId, input);
    setState((s) => ({ ...s, history }));
    await load(month);
  }, [api, load, month]);

  /** Führt eine Änderung aus, lädt danach neu. Fehler erscheinen oben auf der Seite. */
  const run = useCallback(async (step: () => Promise<void>): Promise<void> => {
    try {
      await step();
      setState((s) => ({ ...s, error: null }));
    } catch (err) {
      setState((s) => ({ ...s, error: errorText(err) }));
    }
    await load(month);
  }, [load, month]);

  /** Entscheidet eine Abweichung zum Auszugswert (übernehmen oder behalten). Fehler erscheinen oben auf der Seite. */
  const decideStatement = useCallback((bankAccountId: number, take: boolean): Promise<void> => run(async () => {
    const history = await api.decideStatement(month, bankAccountId, take);
    setState((s) => ({ ...s, history }));
  }), [api, month, run]);

  const undo = useCallback(() => run(async () => {
    const res = await ledger.undo();
    setState((s) => ({ ...s, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
  }), [ledger, run]);

  const redo = useCallback(() => run(async () => {
    const res = await ledger.redo();
    setState((s) => ({ ...s, history: { canUndo: res.canUndo, canRedo: res.canRedo } }));
  }), [ledger, run]);

  /** Lädt Bericht und Verlauf neu; für Änderungen in Dialogen, die den Verlauf nicht zurückmelden. */
  const reload = useCallback(async (): Promise<void> => {
    await Promise.all([load(month), loadHistory()]);
  }, [load, loadHistory, month]);

  return { ...state, setBalance, decideStatement, run, undo, redo, reload };
}
