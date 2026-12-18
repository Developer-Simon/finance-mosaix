import { useCallback, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { CompactSelection, type GridSelection } from '@glideapps/glide-data-grid';
import { isTextInput } from './shortcuts';

interface Options {
  selection: GridSelection;
  /** Setzt die Auswahl wie eine Auswahl durch den Nutzer (inklusive Summe in der Fußzeile). */
  applySelection(selection: GridSelection): void;
  scrollTo(col: number, row: number): void;
  /** Letzte Zeile mit einer Buchung; darunter liegen Anhänge- und Summenzeile. */
  lastRow: number;
  /** Spalten, in denen Enter nie springt (Kategorie: Enter wählt dort einen Eintrag). */
  skipColumns?: readonly number[];
}

/**
 * Wie in Excel: Wer mit Tab durch die Spalten läuft und die Zeile mit Enter abschließt, landet in der
 * Zeile darunter in der Spalte, in der die Tab-Folge begann. Jede Mausauswahl und jede Pfeiltaste
 * beginnt eine neue Folge. Die Kategorie-Auswahl meldet kein Enter-Weiterschalten und bleibt deshalb unberührt.
 */
export function useTabReturn({ selection, applySelection, scrollTo, lastRow, skipColumns = [] }: Options) {
  const origin = useRef<number | null>(null);

  const onKeyDownCapture = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        if (origin.current === null) origin.current = selection.current?.cell[0] ?? null;
      } else if (event.key.startsWith('Arrow') && !isTextInput(event.target)) {
        origin.current = null;
      }
    },
    [selection],
  );

  const onMouseDownCapture = useCallback((event: MouseEvent) => {
    // Klicks im Eingabefeld des Zell-Editors (Portal) ändern die Auswahl nicht.
    if ((event.target as Element | null)?.closest?.('#portal')) return;
    origin.current = null;
  }, []);

  const onFinishedEditing = useCallback(
    (_value: unknown, movement: readonly [number, number]) => {
      const startCol = origin.current;
      if (startCol === null || movement[0] !== 0 || movement[1] !== 1) return;
      origin.current = null;
      const cell = selection.current?.cell;
      if (cell === undefined || cell[0] === startCol || skipColumns.includes(cell[0]) || cell[1] + 1 > lastRow) return;
      const row = cell[1] + 1;
      applySelection({
        current: { cell: [startCol, row], range: { x: startCol, y: row, width: 1, height: 1 }, rangeStack: [] },
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
      });
      scrollTo(startCol, row);
    },
    [selection, applySelection, scrollTo, lastRow, skipColumns],
  );

  return { onKeyDownCapture, onMouseDownCapture, onFinishedEditing };
}
