import { useEffect, useRef, useState } from 'react';
import { errorText } from '../i18n';

export interface PriceQueue {
  enqueue(securityId: number, month: string, input: string): void;
  /** Eingaben des angezeigten Monats, die noch nicht gespeichert sind. */
  pending: ReadonlyMap<number, string>;
  /** Fehlermeldungen des angezeigten Monats je Wertpapier. */
  errors: ReadonlyMap<number, string>;
}

interface Job {
  securityId: number;
  month: string;
  input: string;
  seq: number;
}

/** Zustand eines Monats: Eingaben und Fehler, die zu ihm gehören. */
interface MonthState {
  month: string;
  pending: ReadonlyMap<number, string>;
  errors: ReadonlyMap<number, string>;
}

const emptyOf = (month: string): MonthState => ({ month, pending: new Map(), errors: new Map() });

function withEntry<V>(map: ReadonlyMap<number, V>, key: number, value: V): ReadonlyMap<number, V> {
  return new Map(map).set(key, value);
}

function withoutEntry<V>(map: ReadonlyMap<number, V>, key: number): ReadonlyMap<number, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}

/**
 * Speichert Kurse nacheinander in Eingabereihenfolge. Ein Fehler hält die Schlange nicht an.
 * `pending` und `errors` gelten nur für `shownMonth`; ein Monatswechsel leert beide. Wartende Kurse
 * aus dem alten Monat werden trotzdem gespeichert, nur ihre Anzeige entfällt.
 */
export function usePriceQueue(
  save: (securityId: number, month: string, input: string) => Promise<void>,
  shownMonth: string,
): PriceQueue {
  const [state, setState] = useState<MonthState>(() => emptyOf(shownMonth));
  const shown = useRef(shownMonth);
  shown.current = shownMonth;
  const tail = useRef<Promise<void>>(Promise.resolve());
  const latestSeq = useRef(new Map<number, number>());
  const seqCounter = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;

  // Beim Monatswechsel leert sich die Anzeige; ein späteres Zurück zeigt nichts Altes.
  useEffect(() => {
    setState(emptyOf(shownMonth));
  }, [shownMonth]);

  /** Ändert die Anzeige nur, wenn `month` der gezeigte ist. */
  function update(month: string, change: (s: MonthState) => MonthState): void {
    if (month !== shown.current) return;
    setState((prev) => change(prev.month === month ? prev : emptyOf(month)));
  }

  function run(job: Job): Promise<void> {
    return saveRef.current(job.securityId, job.month, job.input).then(
      () => settle(job, null),
      (err: unknown) => settle(job, errorText(err)),
    );
  }

  /** Nach Abschluss eines Kurses: Anzeige nur aktualisieren, wenn der Monat noch der gezeigte ist. */
  function settle(job: Job, error: string | null): void {
    const isLatest = latestSeq.current.get(job.securityId) === job.seq;
    update(job.month, (s) => ({
      month: s.month,
      pending: isLatest ? withoutEntry(s.pending, job.securityId) : s.pending,
      // Ein abgelehnter älterer Versuch darf die Meldung eines neueren Eintrags nicht setzen.
      errors: error === null || !isLatest ? s.errors : withEntry(s.errors, job.securityId, error),
    }));
  }

  function enqueue(securityId: number, month: string, input: string): void {
    const seq = ++seqCounter.current;
    latestSeq.current.set(securityId, seq);
    update(month, (s) => ({
      month: s.month,
      pending: withEntry(s.pending, securityId, input),
      errors: withoutEntry(s.errors, securityId),
    }));
    const job: Job = { securityId, month, input, seq };
    tail.current = tail.current.then(() => run(job));
  }

  const visible = state.month === shownMonth ? state : emptyOf(shownMonth);
  return { enqueue, pending: visible.pending, errors: visible.errors };
}
