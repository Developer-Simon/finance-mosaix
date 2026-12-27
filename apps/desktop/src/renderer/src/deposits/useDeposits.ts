import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DepositReport } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import type { HistoryState, LedgerApi } from '../api/ledger';
import { errorText } from '../i18n';

export interface DepositsState {
  /** Bericht des zuletzt angefragten Monats; null, solange der erste Bericht fehlt. */
  report: DepositReport | null;
  error: string | null;
  history: HistoryState;
  /** Zählt nach jedem erfolgreichen Schritt hoch, damit das Seitenblatt neu lädt. */
  revision: number;
}

const NO_HISTORY: HistoryState = { canUndo: false, canRedo: false };

/**
 * Lädt den Festgeld-Bericht. Jede Anfrage bekommt eine Nummer; eine Antwort zählt nur,
 * wenn sie die jüngste ist. So verwirft ein Monatswechsel die späte Antwort des alten Monats.
 */
export function useDeposits(api: DepositsApi, ledger: LedgerApi, month: string) {
  const [state, setState] = useState<DepositsState>({ report: null, error: null, history: NO_HISTORY, revision: 0 });
  const latest = useRef(0);
  // Der zuletzt geladene Verlauf, synchron lesbar: direkt nach einem Schritt ist der State noch nicht neu gerendert.
  const historyRef = useRef<HistoryState>(NO_HISTORY);
  // Der Monat, der gerade angezeigt wird; ein Schritt lädt ihn neu, auch wenn er während des Schritts gewechselt hat.
  const current = useRef(month);
  useLayoutEffect(() => {
    current.current = month;
  }, [month]);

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

  /** Holt den Verlauf (Rückgängig/Wiederholen) neu; ohne Verlauf bleiben die Knöpfe deaktiviert. */
  const loadHistory = useCallback(async (): Promise<void> => {
    try {
      const history = await ledger.history();
      historyRef.current = history;
      setState((s) => ({ ...s, history }));
    } catch {
      // Ohne Verlauf bleiben die Knöpfe deaktiviert.
    }
  }, [ledger]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  /**
   * Führt genau einen Schritt aus (eine Änderung im Verlauf) und lädt danach Bericht und Verlauf neu.
   * Fehler gehen an den Aufrufer.
   */
  const change = useCallback(async (step: () => Promise<unknown>): Promise<void> => {
    try {
      await step();
      setState((s) => ({ ...s, revision: s.revision + 1, error: null }));
    } finally {
      await Promise.all([load(current.current), loadHistory()]);
    }
  }, [load, loadHistory]);

  return { ...state, change, historyRef };
}
