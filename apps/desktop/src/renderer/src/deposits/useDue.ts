import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Api } from '../api/client';
import type { ScreenId } from '../shell/nav';

/**
 * Ob mindestens ein Festgeld fällig ist. Holt beim Buch- und Seitenwechsel neu und auf Anfrage über `refresh`.
 * Fehler und fehlende Festgeld-API ergeben `false`.
 */
export function useDue(api: Api, bookId: string, active: ScreenId): { due: boolean; refresh(): void } {
  const [due, setDue] = useState(false);
  const [revision, setRevision] = useState(0);
  const depositsApi = useMemo(() => (typeof api.deposits === 'function' ? api.deposits(bookId) : null), [api, bookId]);

  useEffect(() => {
    if (!depositsApi) return;
    let current = true;
    // Auch ein Aufruf, der sofort wirft, zählt als Fehler.
    Promise.resolve().then(() => depositsApi.due()).then(
      (result) => {
        if (current) setDue((result?.count ?? 0) > 0);
      },
      () => {
        if (current) setDue(false);
      },
    );
    return () => {
      current = false;
    };
  }, [depositsApi, active, revision]);

  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  return { due, refresh };
}
