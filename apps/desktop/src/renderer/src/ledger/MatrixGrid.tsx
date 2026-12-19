import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CompactSelection,
  DataEditor,
  GridCellKind,
  type DataEditorRef,
  type EditListItem,
  type GridCell,
  type GridSelection,
  type Item,
  type ProvideEditorComponent,
  type Theme,
} from '@glideapps/glide-data-grid';
import { formatCents } from '@mosaix/core/money';
import type { BatchResult, LedgerOp, Transaction } from '@mosaix/core';
import { t } from '../i18n';
import { ChoiceEditor, type Choice } from './ChoiceEditor';
import { gridThemeFromCss } from './gridTheme';
import { listCell, type ListColumn } from './listModel';
import { matrixCell, matrixColumns, matrixColumnTotals, type MatrixColumn } from './matrixModel';
import { applyCell, blankBookingOp, editsToOps, pasteToEdits, type CellEdit, type EditColumn } from './pasteBatch';
import { shortcutFor } from './shortcuts';
import { useTabReturn } from './useTabReturn';
import type { ListGrid } from './ListGrid';
import { useAppendedRow } from './useAppendedRow';

type Tone = 'muted' | 'warning' | 'positive';
interface Styles { theme: Partial<Theme>; tones: Record<Tone, string>; summaryBg: string }

const TEXT_COLUMN = 0;
const EMPTY_SELECTION: GridSelection = { current: undefined, columns: CompactSelection.empty(), rows: CompactSelection.empty() };

function readStyles(): Styles {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    theme: gridThemeFromCss(style),
    tones: { muted: read('--text-3'), warning: read('--warn'), positive: read('--income') },
    summaryBg: read('--bg'),
  };
}

/** Schmal genug für kurze Namen, breit genug für Summen wie -12.345,67 und lange Namen wie „Bildung/Beruf“. */
function categoryWidth(title: string): number {
  return Math.min(112, Math.max(92, Math.ceil([...title].length * 6.3 + 26)));
}

function choiceEditor(choices: Choice[]): ProvideEditorComponent<GridCell> {
  return function ChoiceCellEditor({ value, onFinishedEditing }) {
    const initial = value.kind === GridCellKind.Text ? value.data : '';
    return (
      <ChoiceEditor
        choices={choices}
        initial={initial}
        preselect
        onPick={(choice) => {
          if (value.kind !== GridCellKind.Text) return onFinishedEditing(undefined);
          onFinishedEditing({ ...value, data: choice.label, displayData: choice.label });
        }}
        onCancel={() => onFinishedEditing(undefined)}
      />
    );
  };
}

/** Summe der Teilzeilen einer Kategorie in ganzen Cent. */
function categoryCents(tx: Transaction, categoryId: number): number {
  return tx.lines.filter((line) => line.categoryId === categoryId).reduce((sum, line) => sum + line.amountCents, 0);
}

export function MatrixGrid(props: Omit<Parameters<typeof ListGrid>[0], 'onOpenSplit' | 'onRowMenu'> & { onOpenSplit(tx: Transaction): void }) {
  const { transactions, lookups, defaultAccountId, onOps, onError, onSelectionChange, onOpenSplit, focusNewRow } = props;
  const gridRef = useRef<DataEditorRef>(null);
  const columnOf = useRef(new WeakMap<object, ListColumn>());
  const [styles, setStyles] = useState<Styles>(readStyles);
  const [selection, setSelection] = useState<GridSelection>(EMPTY_SELECTION);

  const columns: MatrixColumn[] = useMemo(() => matrixColumns(lookups.categories), [lookups.categories]);
  // Spalte 0 = Text, 1..n = Kategorien, letzte = Konto. Die Summenzeile ist die letzte Datenzeile.
  const editColumns: EditColumn[] = useMemo(
    () => ['text', ...columns.map((c) => ({ categoryId: c.categoryId })), 'account'],
    [columns],
  );
  const glideColumns = useMemo(
    () => [
      { id: 'text', title: t('ledger.col.text'), width: 200, grow: 1 },
      ...columns.map((c) => ({ id: `cat-${c.categoryId}`, title: c.title, group: c.group, width: categoryWidth(c.title) })),
      { id: 'account', title: t('ledger.col.account'), width: 120 },
    ],
    [columns],
  );
  const accountIndex = editColumns.length - 1;
  const summaryRow = transactions.length;
  const totals = useMemo(() => matrixColumnTotals(transactions, columns), [transactions, columns]);

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => setStyles(readStyles());
    query.addEventListener('change', refresh);
    return () => query.removeEventListener('change', refresh);
  }, []);

  const focusRow = useCallback((row: number) => {
    setSelection({
      current: { cell: [TEXT_COLUMN, row], range: { x: TEXT_COLUMN, y: row, width: 1, height: 1 }, rangeStack: [] },
      columns: CompactSelection.empty(),
      rows: CompactSelection.empty(),
    });
    gridRef.current?.scrollTo(TEXT_COLUMN, row);
  }, []);

  const createBlank = useCallback(async (): Promise<number | undefined> => {
    const result: BatchResult | null = await onOps([blankBookingOp(lookups.month, defaultAccountId, transactions[transactions.length - 1])], { skipped: 0 });
    return result?.created[0];
  }, [lookups.month, defaultAccountId, onOps, transactions]);

  const scrollTo = useCallback((col: number, row: number) => gridRef.current?.scrollTo(col, row), []);
  const tabReturn = useTabReturn({
    selection,
    applySelection: onGridSelectionChange,
    scrollTo,
    lastRow: transactions.length - 1,
  });

  const appendBlank = useAppendedRow({ transactions, focusNewRow, createBlank, focusRow });

  const accountEditor = useMemo(
    () => choiceEditor(lookups.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, label: a.name }))),
    [lookups.accounts],
  );

  const getCellContent = useCallback(
    ([col, row]: Item): GridCell => {
      const isSummary = row === summaryRow;
      const tx = transactions[row];
      const isCategory = col > TEXT_COLUMN && col < accountIndex;
      const column = col === accountIndex ? 'account' : 'text';

      if (isSummary) {
        const text = col === TEXT_COLUMN ? t('ledger.matrix.total') : isCategory ? formatCents(totals[col - 1] ?? 0) : '';
        return {
          kind: GridCellKind.Text,
          data: text,
          displayData: text,
          allowOverlay: false,
          readonly: true,
          contentAlign: isCategory ? 'right' : undefined,
          themeOverride: { bgCell: styles.summaryBg, baseFontStyle: '600 13px' },
        };
      }

      let cell: { display: string; raw: string; tone: 'normal' | Tone };
      if (!tx) cell = { display: '', raw: '', tone: 'normal' };
      else if (isCategory) cell = matrixCell(tx, columns[col - 1]!.categoryId);
      else cell = listCell(tx, column, lookups);

      const content: GridCell = {
        kind: GridCellKind.Text,
        data: cell.raw,
        displayData: cell.display,
        allowOverlay: true,
        contentAlign: isCategory ? 'right' : undefined,
        themeOverride: cell.tone === 'normal' ? undefined : { textDark: styles.tones[cell.tone] },
      };
      if (col === accountIndex) columnOf.current.set(content, 'account');
      return content;
    },
    [transactions, lookups, styles, summaryRow, accountIndex, columns, totals],
  );

  const provideEditor = useCallback(
    (content: GridCell) => (columnOf.current.get(content) === 'account' ? { editor: accountEditor, disablePadding: true, disableStyling: true } : undefined),
    [accountEditor],
  );

  /** Entfernt die Summenzeile aus allen Bearbeitungen: sie ist keine Buchung. */
  function bookingEdits(edits: CellEdit[]): CellEdit[] {
    return edits.filter((edit) => edit.row !== summaryRow);
  }

  function onCellsEdited(newValues: readonly EditListItem[]): boolean {
    const edits: CellEdit[] = [];
    for (const { location, value } of newValues) {
      const [col, row] = location;
      const column = editColumns[col];
      if (column === undefined || value.kind !== GridCellKind.Text) continue;
      edits.push({ row, col: column, raw: value.data });
    }
    const booking = bookingEdits(edits);

    // Einzelne Zelle mit Fehler: Meldung direkt anzeigen, nichts übernehmen.
    const [only] = booking;
    if (booking.length === 1 && only) {
      const tx = transactions[only.row] ?? null;
      if (tx === null && only.raw.trim() === '') return true;
      const result = applyCell(tx, only, lookups, { accountId: defaultAccountId });
      if ('error' in result) {
        onError(t(result.error, result.vars));
        return true;
      }
    }

    const { ops, skipped } = editsToOps(booking, transactions, lookups, { accountId: defaultAccountId });
    if (ops.length > 0 || skipped > 0) onOps(ops, { skipped });
    return true;
  }

  function onDelete(sel: GridSelection): boolean {
    const rows = sel.rows.toArray();
    if (rows.length > 0) {
      const ops: LedgerOp[] = rows
        .map((row) => transactions[row])
        .filter((tx): tx is Transaction => tx !== undefined)
        .map((tx) => ({ type: 'delete', id: tx.id }));
      if (ops.length > 0) onOps(ops, { skipped: 0 });
      return false;
    }

    const range = sel.current?.range;
    if (!range) return false;
    const edits: CellEdit[] = [];
    let skipped = 0;
    for (let row = range.y; row < range.y + range.height; row++) {
      for (let col = range.x; col < range.x + range.width; col++) {
        if (row === summaryRow) continue;
        const column = editColumns[col];
        if (column === 'text' || (column !== undefined && typeof column !== 'string')) {
          edits.push({ row, col: column, raw: '' });
        } else {
          skipped++;
        }
      }
    }
    const result = editsToOps(edits, transactions, lookups, { accountId: defaultAccountId });
    if (result.ops.length > 0 || result.skipped + skipped > 0) {
      onOps(result.ops, { skipped: result.skipped + skipped });
    }
    return false;
  }

  function onGridSelectionChange(sel: GridSelection): void {
    setSelection(sel);
    const selectedRows = sel.rows.toArray();
    const range = sel.current?.range;
    const rowIndexes = selectedRows.length > 0
      ? selectedRows
      : range ? Array.from({ length: range.height }, (_, i) => range.y + i) : [];
    const rows = rowIndexes.filter((row) => row < transactions.length);

    const colIndexes = sel.columns.length > 0
      ? sel.columns.toArray()
      : range ? Array.from({ length: range.width }, (_, i) => range.x + i) : [];
    const categoryIds = colIndexes
      .filter((col) => col > TEXT_COLUMN && col < accountIndex)
      .map((col) => columns[col - 1]!.categoryId);

    let amountCents: number | null = null;
    if (categoryIds.length > 0) {
      amountCents = rows.reduce(
        (sum, row) => sum + categoryIds.reduce((inner, id) => inner + categoryCents(transactions[row]!, id), 0),
        0,
      );
    }
    onSelectionChange({ rows, amountCents });
  }

  function onPaste(target: Item, values: readonly (readonly string[])[]): boolean {
    // Zeilen hinter dem letzten Eintrag (inkl. der Summenzeile) werden zu neuen Buchungen.
    const edits = pasteToEdits([target[0], target[1]], values, editColumns);
    const { ops, skipped } = editsToOps(edits, transactions, lookups, { accountId: defaultAccountId });
    if (ops.length > 0 || skipped > 0) onOps(ops, { skipped });
    return false;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const platform = navigator.platform.includes('Mac') ? 'mac' : 'other';
    if (shortcutFor(event.nativeEvent, platform) !== 'split') return;
    const cell = selection.current?.cell;
    const tx = cell ? transactions[cell[1]] : undefined;
    if (tx) {
      event.preventDefault();
      onOpenSplit(tx);
    }
  }

  return (
    <div
      className="gridwrap"
      onKeyDown={onKeyDown}
      onKeyDownCapture={tabReturn.onKeyDownCapture}
      onMouseDownCapture={tabReturn.onMouseDownCapture}
    >
      <DataEditor
        ref={gridRef}
        columns={glideColumns}
        rows={transactions.length + 1}
        getCellContent={getCellContent}
        provideEditor={provideEditor}
        groupHeaderHeight={28}
        freezeColumns={1}
        rowMarkers="number"
        trailingRowOptions={{ hint: t('ledger.newRow'), sticky: true, tint: true, targetColumn: TEXT_COLUMN }}
        getCellsForSelection
        keybindings={{ goLeftCellRetainSelection: false, goRightCellRetainSelection: false }}
        onPaste={onPaste}
        onRowAppended={appendBlank}
        smoothScrollX={false}
        smoothScrollY={false}
        theme={styles.theme}
        gridSelection={selection}
        onGridSelectionChange={onGridSelectionChange}
        onCellsEdited={onCellsEdited}
        onDelete={onDelete}
        onFinishedEditing={tabReturn.onFinishedEditing}
      />
    </div>
  );
}
