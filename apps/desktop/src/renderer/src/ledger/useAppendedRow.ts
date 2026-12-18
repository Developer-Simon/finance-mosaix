import { useCallback, useEffect, useRef, useState } from 'react';
import type { Transaction } from '@mosaix/core';

interface Options {
  transactions: readonly Transaction[];
  /** Zähler: jede Änderung hängt eine leere Buchung an. Der Mount-Wert zählt nicht. */
  focusNewRow?: number;
  /** Legt eine leere Buchung an und liefert deren ID, sofern sie entstanden ist. */
  createBlank(): Promise<number | undefined>;
  /** Markiert die Zeile (Spalte Text) und scrollt dorthin. */
  focusRow(row: number): void;
}

/**
 * Anhängen einer leeren Buchung. Die Zeile wird über ihre ID gesucht, nicht über die letzte Position,
 * weil die Liste nach Datum sortiert ist. Das Promise löst mit dem Zeilenindex auf, damit Glide
 * (onRowAppended) die richtige Zeile öffnet.
 */
export function useAppendedRow({ transactions, focusNewRow, createBlank, focusRow }: Options): () => Promise<number | undefined> {
  const [pendingId, setPendingId] = useState<number | null>(null);
  const waiter = useRef<((row: number | undefined) => void) | null>(null);
  const seen = useRef(focusNewRow);

  const append = useCallback(
    (): Promise<number | undefined> =>
      new Promise((resolve) => {
        void createBlank().then((id) => {
          if (id === undefined) {
            resolve(undefined);
            return;
          }
          waiter.current = resolve;
          setPendingId(id);
        });
      }),
    [createBlank],
  );

  useEffect(() => {
    if (focusNewRow === undefined || focusNewRow === seen.current) return;
    seen.current = focusNewRow;
    void append();
  }, [focusNewRow, append]);

  useEffect(() => {
    if (pendingId === null) return;
    const row = transactions.findIndex((tx) => tx.id === pendingId);
    if (row < 0) return;
    setPendingId(null);
    const resolve = waiter.current;
    waiter.current = null;
    focusRow(row);
    resolve?.(row);
  }, [pendingId, transactions, focusRow]);

  return append;
}
