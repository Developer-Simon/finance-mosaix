import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Api } from '../api/client';
import type { ScreenId } from '../shell/nav';

/**
 * Ob der Zähler der Ladefunktion über null liegt. Holt beim Buch- und Seitenwechsel neu und auf Anfrage über `refresh`.
 * Fehler und fehlende Ladefunktion (`null`) ergeben `false`.
 */
export function useFlag(
  load: (() => Promise<{ count: number }>) | null,
  active: ScreenId,
): { flag: boolean; refresh(): void } {
  const [flag, setFlag] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!load) return;
    let current = true;
    // Auch ein Aufruf, der sofort wirft, zählt als Fehler.
    Promise.resolve().then(() => load()).then(
      (result) => {
        if (current) setFlag((result?.count ?? 0) > 0);
      },
      () => {
        if (current) setFlag(false);
      },
    );
    return () => {
      current = false;
    };
  }, [load, active, revision]);

  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  return { flag, refresh };
}

/** Ob mindestens ein Festgeld fällig ist. Fehler und fehlende Festgeld-API ergeben `false`. */
export function useDue(api: Api, bookId: string, active: ScreenId): { due: boolean; refresh(): void } {
  const depositsApi = useMemo(() => (typeof api.deposits === 'function' ? api.deposits(bookId) : null), [api, bookId]);
  const load = useMemo(() => (depositsApi ? () => depositsApi.due() : null), [depositsApi]);
  const { flag, refresh } = useFlag(load, active);
  return { due: flag, refresh };
}

/** Ob im laufenden Monat Kurse fehlen. Fehler und fehlende Portfolio-API ergeben `false`. */
export function useMissingPrices(api: Api, bookId: string, active: ScreenId): { missing: boolean; refresh(): void } {
  const load = useMemo(
    () => (typeof api.portfolio === 'function' ? () => api.portfolio(bookId).missing() : null),
    [api, bookId],
  );
  const { flag, refresh } = useFlag(load, active);
  return { missing: flag, refresh };
}
