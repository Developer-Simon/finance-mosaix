import { useEffect, useRef, useState } from 'react';
import { errorText } from '../i18n';

export interface DetailState<T> {
  data: T | null;
  error: string | null;
}

/**
 * Lädt eine Einzelheit neu, sobald sich `deps` ändert. Bis die neue Antwort da ist, bleiben die alten Daten stehen.
 * Eine Antwort zählt nur, wenn sie zur jüngsten Anfrage gehört: eine späte Antwort des alten Monats wird verworfen.
 */
export function useDetail<T>(load: () => Promise<T>, deps: readonly unknown[]): DetailState<T> {
  const [state, setState] = useState<DetailState<T>>({ data: null, error: null });
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const mine = ++latest.current;
    const run = async () => {
      try {
        const data = await loadRef.current();
        if (mine !== latest.current) return;
        setState({ data, error: null });
      } catch (err) {
        if (mine !== latest.current) return;
        setState((s) => ({ ...s, error: errorText(err) }));
      }
    };
    void run();
    // Nur die Abhängigkeiten aus dem Aufrufer zählen; `load` wird über die Referenz immer aktuell gehalten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}
