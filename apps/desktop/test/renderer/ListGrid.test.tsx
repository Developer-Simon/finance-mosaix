import { forwardRef } from 'react';
import { act, render } from '@testing-library/react';
import { CompactSelection, type GridSelection } from '@glideapps/glide-data-grid';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ListGrid } from '../../src/renderer/src/ledger/ListGrid';
import { lk, mkTx } from './fixtures';

// DataEditor wird durch eine Attrappe ersetzt, die ihre Props festhält.
const grid = vi.hoisted(() => ({ props: undefined as Record<string, unknown> | undefined }));

vi.mock('@glideapps/glide-data-grid', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@glideapps/glide-data-grid')>();
  return {
    ...actual,
    DataEditor: forwardRef((props: Record<string, unknown>) => {
      grid.props = props;
      return null;
    }),
  };
});

const transactions = [
  mkTx({ id: 1, lines: [{ amountCents: 100 }] }),
  mkTx({ id: 2, lines: [{ amountCents: 200 }] }),
  mkTx({ id: 3, lines: [{ amountCents: 400 }] }),
];

function renderGrid(onSelectionChange = vi.fn()) {
  render(
    <ListGrid
      transactions={transactions}
      lookups={lk}
      defaultAccountId={1}
      onOps={vi.fn(() => Promise.resolve(null))}
      onError={vi.fn()}
      onSelectionChange={onSelectionChange}
      onOpenSplit={vi.fn()}
      onRowMenu={vi.fn()}
    />,
  );
  return onSelectionChange;
}

describe('ListGrid row selection', () => {
  beforeEach(() => {
    grid.props = undefined;
  });

  test('selects rows by their number', () => {
    renderGrid();
    expect(grid.props?.rowMarkers).toBe('clickable-number');
  });

  test('reports rows that are not adjacent', () => {
    const onSelectionChange = renderGrid();
    const selection: GridSelection = {
      current: undefined,
      columns: CompactSelection.empty(),
      rows: CompactSelection.fromSingleSelection(0).add(2),
    };
    const onGridSelectionChange = grid.props?.onGridSelectionChange as (sel: GridSelection) => void;
    act(() => onGridSelectionChange(selection));
    expect(onSelectionChange).toHaveBeenLastCalledWith({ rows: [0, 2], amountCents: 500 });
  });
});
