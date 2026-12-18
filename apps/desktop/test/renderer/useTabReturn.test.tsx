import { renderHook } from '@testing-library/react';
import { CompactSelection, type GridSelection } from '@glideapps/glide-data-grid';
import { describe, expect, test, vi } from 'vitest';
import { useTabReturn } from '../../src/renderer/src/ledger/useTabReturn';

function at(col: number, row: number): GridSelection {
  return {
    current: { cell: [col, row], range: { x: col, y: row, width: 1, height: 1 }, rangeStack: [] },
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
  };
}

const key = (k: string, target: unknown = document.body) => ({ key: k, target }) as never;

function setup(selection: GridSelection, over: { lastRow?: number; skipColumns?: number[] } = {}) {
  const applySelection = vi.fn();
  const scrollTo = vi.fn();
  const hook = renderHook((props: { selection: GridSelection }) =>
    useTabReturn({ selection: props.selection, applySelection, scrollTo, lastRow: over.lastRow ?? 5, skipColumns: over.skipColumns }),
  { initialProps: { selection } });
  return { hook, applySelection, scrollTo };
}

describe('useTabReturn', () => {
  test('Enter nach einer Tab-Folge springt in die Startspalte der Zeile darunter', () => {
    const { hook, applySelection, scrollTo } = setup(at(1, 2));
    hook.result.current.onKeyDownCapture(key('Tab'));
    hook.rerender({ selection: at(4, 2) });
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).toHaveBeenCalledOnce();
    expect(applySelection.mock.calls[0]![0].current.cell).toEqual([1, 3]);
    expect(scrollTo).toHaveBeenCalledWith(1, 3);
  });

  test('ohne vorherige Tab-Folge bleibt Enter beim Standardverhalten', () => {
    const { hook, applySelection } = setup(at(4, 2));
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).not.toHaveBeenCalled();
  });

  test('ein Mausklick beendet die Tab-Folge, ein Klick im Editor-Portal nicht', () => {
    const { hook, applySelection } = setup(at(1, 2));
    hook.result.current.onKeyDownCapture(key('Tab'));
    const portal = document.createElement('div');
    portal.id = 'portal';
    const inner = document.createElement('input');
    portal.append(inner);
    document.body.append(portal);
    hook.result.current.onMouseDownCapture({ target: inner } as never);
    hook.rerender({ selection: at(4, 2) });
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).toHaveBeenCalledOnce();
    portal.remove();

    applySelection.mockClear();
    hook.result.current.onKeyDownCapture(key('Tab'));
    hook.result.current.onMouseDownCapture({ target: document.body } as never);
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).not.toHaveBeenCalled();
  });

  test('Pfeiltasten beginnen eine neue Folge, Pfeile in Eingabefeldern nicht', () => {
    const { hook, applySelection } = setup(at(1, 2));
    hook.result.current.onKeyDownCapture(key('Tab'));
    hook.result.current.onKeyDownCapture(key('ArrowLeft', document.createElement('input')));
    hook.rerender({ selection: at(3, 2) });
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).toHaveBeenCalledOnce();

    applySelection.mockClear();
    hook.result.current.onKeyDownCapture(key('Tab'));
    hook.result.current.onKeyDownCapture(key('ArrowDown'));
    hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(applySelection).not.toHaveBeenCalled();
  });

  test('in der Kategorie-Spalte und nach der letzten Buchung springt nichts', () => {
    const skip = setup(at(1, 2), { skipColumns: [3] });
    skip.hook.result.current.onKeyDownCapture(key('Tab'));
    skip.hook.rerender({ selection: at(3, 2) });
    skip.hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(skip.applySelection).not.toHaveBeenCalled();

    const last = setup(at(1, 5), { lastRow: 5 });
    last.hook.result.current.onKeyDownCapture(key('Tab'));
    last.hook.rerender({ selection: at(4, 5) });
    last.hook.result.current.onFinishedEditing(undefined, [0, 1]);
    expect(last.applySelection).not.toHaveBeenCalled();
  });

  test('Tab als Bewegung ändert nichts', () => {
    const { hook, applySelection } = setup(at(1, 2));
    hook.result.current.onKeyDownCapture(key('Tab'));
    hook.result.current.onFinishedEditing(undefined, [1, 0]);
    expect(applySelection).not.toHaveBeenCalled();
  });
});
