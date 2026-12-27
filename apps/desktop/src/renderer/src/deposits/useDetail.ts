import { useEffect, useRef, useState } from 'react';
import { errorText } from '../i18n';

export interface DetailState<T> {
  data: T | null;
  error: string | null;
}

interface Stored<T> extends DetailState<T> {
  /** Zu welchem Schlüssel die Antwort gehört. */
  key: unknown;
}

/**
 * Lädt eine Einzelheit neu, sobald sich `deps` ändert. Bis die neue Antwort da ist, bleiben die alten Daten stehen.
 * Eine Antwort zählt nur, wenn sie zur jüngsten Anfrage gehört: eine späte Antwort des alten Monats wird verworfen.
 *
 * `key` nennt, welches Objekt geladen wird (etwa die Festgeld-Id). Wechselt der Schlüssel, gehören die alten Daten
 * nicht mehr dazu: der Hook liefert dann `null`, bis die Antwort für den neuen Schlüssel da ist. Ohne Wechsel
 * (Monat, Änderung) bleibt der Inhalt stehen, damit nichts flackert.
 */
export function useDetail<T>(load: () => Promise<T>, deps: readonly unknown[], key?: unknown): DetailState<T> {
  const [stored, setStored] = useState<Stored<T>>({ data: null, error: null, key });
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const mine = ++latest.current;
    const run = async () => {
      try {
        const data = await loadRef.current();
        if (mine !== latest.current) return;
        setStored({ data, error: null, key });
      } catch (err) {
        if (mine !== latest.current) return;
        setStored((s) => ({ data: s.key === key ? s.data : null, error: errorText(err), key }));
      }
    };
    void run();
    // Nur die Abhängigkeiten aus dem Aufrufer zählen; `load` wird über die Referenz immer aktuell gehalten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  if (stored.key !== key) return { data: null, error: null };
  return { data: stored.data, error: stored.error };
}
