import { useEffect, useState } from 'react';
import { errorText } from '../i18n';

export interface ReportState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/** Lädt einen Bericht neu, sobald sich `deps` ändern. Veraltete Antworten werden verworfen. */
export function useReport<T>(load: () => Promise<T>, deps: readonly unknown[]): ReportState<T> {
  const [state, setState] = useState<ReportState<T>>({ data: null, error: null, loading: true });

  useEffect(() => {
    let stale = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    load().then(
      (data) => {
        if (!stale) setState({ data, error: null, loading: false });
      },
      (err: unknown) => {
        if (!stale) setState({ data: null, error: errorText(err), loading: false });
      },
    );
    return () => {
      stale = true;
    };
  }, deps);

  return state;
}
