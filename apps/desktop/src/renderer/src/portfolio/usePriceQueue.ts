import { useRef, useState } from 'react';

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

/**
 * Speichert Kurse nacheinander in Eingabereihenfolge. Ein Fehler hält die Schlange nicht an.
 * `pending` und `errors` gelten nur für den Monat, der zuletzt eingereiht wurde; ein Monatswechsel
 * leert beide. Wartende Kurse aus dem alten Monat werden trotzdem gespeichert.
 */
export function usePriceQueue(
  save: (securityId: number, month: string, input: string) => Promise<void>,
): PriceQueue {
  const [pending, setPending] = useState<ReadonlyMap<number, string>>(() => new Map());
  const [errors, setErrors] = useState<ReadonlyMap<number, string>>(() => new Map());
  const shownMonth = useRef<string | null>(null);
  const tail = useRef<Promise<void>>(Promise.resolve());
  const latestSeq = useRef(new Map<number, number>());
  const seqCounter = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;

  function run(job: Job): Promise<void> {
    return saveRef.current(job.securityId, job.month, job.input).then(
      () => settle(job, null),
      (err: unknown) => settle(job, err instanceof Error ? err.message : String(err)),
    );
  }

  /** Nach Abschluss eines Kurses: Anzeige nur aktualisieren, wenn der Monat noch der gezeigte ist. */
  function settle(job: Job, error: string | null): void {
    if (shownMonth.current !== job.month) return;
    const isLatest = latestSeq.current.get(job.securityId) === job.seq;
    if (isLatest) {
      setPending((prev) => {
        const next = new Map(prev);
        next.delete(job.securityId);
        return next;
      });
    }
    if (error !== null) {
      setErrors((prev) => new Map(prev).set(job.securityId, error));
    }
  }

  function enqueue(securityId: number, month: string, input: string): void {
    if (shownMonth.current !== month) {
      shownMonth.current = month;
      setPending(new Map());
      setErrors(new Map());
    }
    const seq = ++seqCounter.current;
    latestSeq.current.set(securityId, seq);
    const job: Job = { securityId, month, input, seq };
    setPending((prev) => new Map(prev).set(securityId, input));
    setErrors((prev) => {
      if (!prev.has(securityId)) return prev;
      const next = new Map(prev);
      next.delete(securityId);
      return next;
    });
    tail.current = tail.current.then(() => run(job));
  }

  return { enqueue, pending, errors };
}
