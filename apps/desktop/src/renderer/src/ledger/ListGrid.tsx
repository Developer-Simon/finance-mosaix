import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CompactSelection,
  DataEditor,
  GridCellKind,
  type CellClickedEventArgs,
  type DataEditorRef,
  type EditListItem,
  type GridCell,
  type GridSelection,
  type Item,
  type ProvideEditorComponent,
  type DrawCellCallback,
  type Theme,
} from '@glideapps/glide-data-grid';
import type { BatchResult, LedgerOp, Transaction } from '@mosaix/core';
import { t } from '../i18n';
import { ChoiceEditor, type Choice, type ChoiceAction } from './ChoiceEditor';
import { gridThemeFromCss } from './gridTheme';
import { defaultDate, LIST_COLUMNS, listCell, netCents, type ListColumn, type Lookups } from './listModel';
import { applyCell, editsToOps, pasteToEdits, type CellEdit } from './pasteBatch';
import { shortcutFor } from './shortcuts';
import { drawPill, pillColors } from './pillCell';
import { CATEGORY_COLOR_VARS } from '../ui/categoryColors';
import { useTabReturn } from './useTabReturn';
import { useAppendedRow } from './useAppendedRow';

type Tone = 'muted' | 'warning' | 'positive';
interface Styles { theme: Partial<Theme>; tones: Record<Tone, string>; vars: Record<string, string> }

const PILL_VARS = [...CATEGORY_COLOR_VARS, '--text', '--line', '--warn', '--warn-soft'];
const PILL_FONT = '500 12px system-ui, -apple-system, "Segoe UI", sans-serif';

/** Breite Spalten teilen sich den freien Platz, damit die Tabelle die Fensterbreite füllt. */
const GROW: Record<ListColumn, number> = { date: 0, account: 1, text: 3, category: 2, amount: 0 };
const CATEGORY_COLUMN = LIST_COLUMNS.findIndex((c) => c.id === 'category');
const SKIP_COLUMNS = [CATEGORY_COLUMN];
const AMOUNT_COLUMN = LIST_COLUMNS.findIndex((c) => c.id === 'amount');
const EMPTY_SELECTION: GridSelection = { current: undefined, columns: CompactSelection.empty(), rows: CompactSelection.empty() };

function readStyles(): Styles {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    theme: gridThemeFromCss(style),
    tones: { muted: read('--text-3'), warning: read('--warn'), positive: read('--income') },
    vars: Object.fromEntries(PILL_VARS.map((name) => [name, read(name)])),
  };
}

function choiceEditor(
  choices: Choice[],
  actionFor?: (close: () => void) => ChoiceAction | undefined,
): ProvideEditorComponent<GridCell> {
  return function ChoiceCellEditor({ value, onFinishedEditing }) {
    const initial = value.kind === GridCellKind.Text ? value.data : '';
    return (
      <ChoiceEditor
        choices={choices}
        initial={initial}
        preselect
        action={actionFor?.(() => onFinishedEditing(undefined))}
        onPick={(choice) => {
          if (value.kind !== GridCellKind.Text) return onFinishedEditing(undefined);
          onFinishedEditing({ ...value, data: choice.label, displayData: choice.label });
        }}
        onCancel={() => onFinishedEditing(undefined)}
      />
    );
  };
}

export function ListGrid(props: {
  transactions: Transaction[];
  lookups: Lookups;
  defaultAccountId: number;
  onOps(ops: LedgerOp[], info: { skipped: number }): Promise<BatchResult | null>;
  onError(message: string): void;
  onSelectionChange(info: { rows: number[]; amountCents: number | null }): void;
  onOpenSplit(tx: Transaction): void;
  /** Rechtsklick auf eine Zelle; `at` in Fensterkoordinaten. */
  onRowMenu(row: number, at: { x: number; y: number }): void;
  focusNewRow?: number;
  /** Markiert die Zeile der Buchung, sobald sie geladen ist; ein neues `n` löst erneut aus. */
  selectTx?: { id: number; n: number };
}) {
  const { transactions, lookups, defaultAccountId, onOps, onError, onSelectionChange, onOpenSplit, onRowMenu, focusNewRow, selectTx } = props;
  const gridRef = useRef<DataEditorRef>(null);
  const handledSelect = useRef<number | undefined>(undefined);
  const columnOf = useRef(new WeakMap<object, ListColumn>());
  const rowOf = useRef(new WeakMap<object, number>());
  // Zeile des gerade geöffneten Kategorie-Editors; gesetzt in provideEditor, bevor der Editor rendert.
  const editingRow = useRef(-1);
  const [styles, setStyles] = useState<Styles>(readStyles);
  const [selection, setSelection] = useState<GridSelection>(EMPTY_SELECTION);

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => setStyles(readStyles());
    query.addEventListener('change', refresh);
    return () => query.removeEventListener('change', refresh);
  }, []);

  const focusRow = useCallback((row: number) => {
    const col = LIST_COLUMNS.findIndex((c) => c.id === 'text');
    setSelection({
      current: { cell: [col, row], range: { x: col, y: row, width: 1, height: 1 }, rangeStack: [] },
      columns: CompactSelection.empty(),
      rows: CompactSelection.empty(),
    });
    gridRef.current?.scrollTo(col, row);
  }, []);

  useEffect(() => {
    if (!selectTx || handledSelect.current === selectTx.n) return;
    const row = transactions.findIndex((tx) => tx.id === selectTx.id);
    if (row < 0) return;
    handledSelect.current = selectTx.n;
    focusRow(row);
  }, [selectTx, transactions, focusRow]);

  const createBlank = useCallback(async (): Promise<number | undefined> => {
    const result = await onOps([{
      type: 'create',
      input: {
        date: defaultDate(lookups.month),
        accountId: defaultAccountId,
        text: '',
        lines: [{ categoryId: null, amountCents: 0 }],
      },
    }], { skipped: 0 });
    return result?.created[0];
  }, [lookups.month, defaultAccountId, onOps, transactions]);

  const scrollTo = useCallback((col: number, row: number) => gridRef.current?.scrollTo(col, row), []);
  const tabReturn = useTabReturn({
    selection,
    applySelection: onGridSelectionChange,
    scrollTo,
    lastRow: transactions.length - 1,
    skipColumns: SKIP_COLUMNS,
  });

  const appendBlank = useAppendedRow({ transactions, focusNewRow, createBlank, focusRow });

  const accountEditor = useMemo(
    () => choiceEditor(lookups.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, label: a.name }))),
    [lookups.accounts],
  );
  const categoryEditor = useMemo(() => {
    const choices: Choice[] = lookups.categories.flatMap((top) =>
      top.children.length === 0
        ? [{ id: top.id, label: top.name }]
        : top.children.map((child) => ({ id: child.id, label: `${top.name} / ${child.name}` })),
    );
    return choiceEditor(choices, (close) => {
      const tx = transactions[editingRow.current];
      if (tx === undefined) return undefined;
      return {
        label: t('ledger.splitAction'),
        onPick: () => {
          close();
          onOpenSplit(tx);
        },
      };
    });
  }, [lookups.categories, transactions, onOpenSplit]);

  const getCellContent = useCallback(
    ([col, row]: Item): GridCell => {
      const column = LIST_COLUMNS[col]!.id;
      const tx = transactions[row];
      const cell = tx ? listCell(tx, column, lookups) : { display: '', raw: '', tone: 'normal' as const };
      const content: GridCell = {
        kind: GridCellKind.Text,
        data: cell.raw,
        displayData: cell.display,
        allowOverlay: true,
        contentAlign: column === 'amount' ? 'right' : undefined,
        themeOverride: cell.tone === 'normal' ? undefined : { textDark: styles.tones[cell.tone] },
      };
      if (column === 'account' || column === 'category') columnOf.current.set(content, column);
      if (column === 'category') rowOf.current.set(content, row);
      return content;
    },
    [transactions, lookups, styles],
  );

  const drawCell = useCallback(
    (args: Parameters<DrawCellCallback>[0], drawContent: () => void) => {
      const tx = transactions[args.row];
      const pill = LIST_COLUMNS[args.col]?.id === 'category' && tx ? listCell(tx, 'category', lookups).pill : undefined;
      if (!pill || args.cell.kind !== GridCellKind.Text) return drawContent();
      const { fill, text } = pillColors(pill, (name) => styles.vars[name] ?? '');
      args.ctx.fillStyle = args.theme.bgCell;
      args.ctx.fillRect(args.rect.x, args.rect.y, args.rect.width, args.rect.height);
      drawPill(args.ctx, args.rect, args.cell.displayData, { fill, text, font: PILL_FONT });
    },
    [transactions, lookups, styles],
  );

  const provideEditor = useCallback(
    (content: GridCell) => {
      const column = columnOf.current.get(content);
      if (column === 'account') return { editor: accountEditor, disablePadding: true, disableStyling: true };
      if (column === 'category') {
        editingRow.current = rowOf.current.get(content) ?? -1;
        return { editor: categoryEditor, disablePadding: true, disableStyling: true };
      }
      return undefined;
    },
    [accountEditor, categoryEditor],
  );

  function onCellsEdited(newValues: readonly EditListItem[]): boolean {
    const edits: CellEdit[] = [];
    for (const { location, value } of newValues) {
      const [col, row] = location;
      const column = LIST_COLUMNS[col];
      if (!column || value.kind !== GridCellKind.Text) continue;
      edits.push({ row, col: column.id, raw: value.data });
    }

    // Einzelne Zelle mit Fehler: Meldung direkt anzeigen, nichts übernehmen.
    const [only] = edits;
    if (edits.length === 1 && only) {
      const tx = transactions[only.row] ?? null;
      if (tx === null && only.raw.trim() === '') return true;
      const result = applyCell(tx, only, lookups, { accountId: defaultAccountId });
      if ('error' in result) {
        onError(t(result.error, result.vars));
        return true;
      }
    }

    const { ops, skipped } = editsToOps(edits, transactions, lookups, { accountId: defaultAccountId });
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
        const column = LIST_COLUMNS[col]?.id;
        if (column === 'text') edits.push({ row, col: 'text', raw: '' });
        else if (column === 'category') edits.push({ row, col: 'category', raw: '' });
        else skipped++;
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
    const rows = selectedRows.length > 0
      ? selectedRows
      : range
        ? Array.from({ length: range.height }, (_, i) => range.y + i).filter((row) => row < transactions.length)
        : [];

    let amountCents: number | null = null;
    const amountSelected = selectedRows.length > 0 || (range !== undefined && range.x <= AMOUNT_COLUMN && AMOUNT_COLUMN < range.x + range.width);
    if (amountSelected) {
      amountCents = rows.reduce((sum, row) => sum + (transactions[row] ? netCents(transactions[row]) : 0), 0);
    }
    onSelectionChange({ rows, amountCents });
  }

  function onPaste(target: Item, values: readonly (readonly string[])[]): boolean {
    const edits = pasteToEdits([target[0], target[1]], values);
    const { ops, skipped } = editsToOps(edits, transactions, lookups, { accountId: defaultAccountId });
    if (ops.length > 0 || skipped > 0) onOps(ops, { skipped });
    return false;
  }

  function onCellActivated([col, row]: Item): void {
    const tx = transactions[row];
    if (tx && LIST_COLUMNS[col]?.id === 'category' && tx.totalCents !== null) onOpenSplit(tx);
  }

  function onCellContextMenu([, row]: Item, event: CellClickedEventArgs): void {
    // Kein natives Menü. Glide liefert `bounds` bereits in Fensterkoordinaten.
    event.preventDefault();
    onRowMenu(row, { x: event.bounds.x + event.localEventX, y: event.bounds.y + event.localEventY });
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
        columns={LIST_COLUMNS.map((c) => ({ id: c.id, title: t(c.titleKey), width: c.width, grow: GROW[c.id] }))}
        rows={transactions.length}
        getCellContent={getCellContent}
        provideEditor={provideEditor}
        drawCell={drawCell}
        rowMarkers="clickable-number"
        trailingRowOptions={{ hint: t('ledger.newRow'), sticky: true, tint: true, targetColumn: 2 }}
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
        onCellActivated={onCellActivated}
        onCellContextMenu={onCellContextMenu}
        onFinishedEditing={tabReturn.onFinishedEditing}
      />
    </div>
  );
}
