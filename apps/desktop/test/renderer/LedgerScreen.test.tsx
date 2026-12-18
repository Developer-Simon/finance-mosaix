import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { LedgerOp, Transaction } from '@mosaix/core';
import { LedgerScreen } from '../../src/renderer/src/ledger/LedgerScreen';
import { accounts, cats, mkTx } from './fixtures';

vi.mock('../../src/renderer/src/ledger/ListGrid', async () => {
  const { createElement } = await import('react');
  type Props = {
    transactions: Transaction[];
    focusNewRow?: number;
    onOps(ops: LedgerOp[], info: { skipped: number }): void;
    onSelectionChange(info: { rows: number[]; amountCents: number | null }): void;
  };
  return {
    ListGrid: (props: Props) =>
      createElement('div', { 'data-testid': 'list', 'data-focus': props.focusNewRow ?? '' },
        createElement('button', { onClick: () => props.onOps([], { skipped: 2 }) }, 'stub-skipped'),
        createElement('button', {
          onClick: () => props.onOps([{ type: 'update', id: 1, input: { date: '2026-07-03', accountId: 1, text: '', lines: [] } }], { skipped: 0 }),
        }, 'stub-move'),
        createElement('button', { onClick: () => props.onSelectionChange({ rows: [0], amountCents: 500 }) }, 'stub-select'),
        createElement('button', {
          onClick: () => props.onOps([{ type: 'create', input: { date: '2026-07-01', accountId: 1, text: '', lines: [] } }], { skipped: 0 }),
        }, 'stub-create-move'),
      ),
  };
});

vi.mock('../../src/renderer/src/ledger/MatrixGrid', async () => {
  const { createElement } = await import('react');
  return { MatrixGrid: () => createElement('div', { 'data-testid': 'matrix' }) };
});

const txs = [
  mkTx({ id: 1, date: '2026-06-02', accountId: 1, lines: [{ id: 1, amountCents: 100 }] }),
  mkTx({ id: 2, date: '2026-06-03', accountId: 1, lines: [{ id: 2, amountCents: -250 }] }),
];

function fakeApi(over: { canUndo?: boolean } = {}) {
  const history = { canUndo: over.canUndo ?? false, canRedo: false };
  const api = {
    accounts: vi.fn().mockResolvedValue(accounts),
    categories: vi.fn().mockResolvedValue(cats),
    history: vi.fn().mockResolvedValue(history),
    transactions: vi.fn().mockResolvedValue(txs),
    batch: vi.fn().mockResolvedValue({ created: [], updated: [1], deleted: [], canUndo: true, canRedo: false }),
    undo: vi.fn(), redo: vi.fn(),
  };
  return api as unknown as LedgerApi & typeof api;
}

function renderScreen(api: LedgerApi, onMonthHint = vi.fn()) {
  render(<LedgerScreen api={api} month="2026-06" onMonthHint={onMonthHint} />);
  return { onMonthHint };
}

beforeEach(() => {
  localStorage.clear();
});

describe('LedgerScreen', () => {
  test('switches between list and matrix and remembers the choice', () => {
    const { unmount } = render(<LedgerScreen api={fakeApi()} month="2026-06" onMonthHint={vi.fn()} />);
    expect(screen.getByTestId('list')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Monatsmatrix' }));
    expect(screen.getByTestId('matrix')).toBeTruthy();
    expect(localStorage.getItem('mosaix.ledgerView')).toBe('matrix');
    unmount();

    render(<LedgerScreen api={fakeApi()} month="2026-06" onMonthHint={vi.fn()} />);
    expect(screen.getByTestId('matrix')).toBeTruthy();
  });

  test('the search runs after the debounce with the month and query', async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi();
      renderScreen(api);
      fireEvent.change(screen.getByPlaceholderText('Suchen'), { target: { value: 'Miete' } });
      expect(api.transactions).not.toHaveBeenCalledWith({ month: '2026-06', q: 'Miete' });
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(api.transactions).toHaveBeenCalledWith({ month: '2026-06', q: 'Miete' });
    } finally {
      vi.useRealTimers();
    }
  });

  test('skipped paste cells show a notice', async () => {
    renderScreen(fakeApi());
    fireEvent.click(screen.getByRole('button', { name: 'stub-skipped' }));
    expect(await screen.findByText('2 Zellen nicht übernommen')).toBeTruthy();
  });

  test('a moved date calls onMonthHint and shows the month name', async () => {
    const api = fakeApi();
    const { onMonthHint } = renderScreen(api);
    fireEvent.click(screen.getByRole('button', { name: 'stub-move' }));
    expect(onMonthHint).toHaveBeenCalledWith('2026-07');
    expect(await screen.findByText('Buchung nach Juli 2026 verschoben')).toBeTruthy();
    expect(api.batch).toHaveBeenCalled();
  });

  test('footer shows count and balance, plus the selection sum', async () => {
    renderScreen(fakeApi());
    expect(await screen.findByText(/2 Buchungen · Saldo -1,50 €/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'stub-select' }));
    expect(await screen.findByText(/Auswahl Σ 5,00 €/)).toBeTruthy();
  });

  test('undo is disabled when there is nothing to undo', async () => {
    renderScreen(fakeApi({ canUndo: false }));
    await screen.findByText(/2 Buchungen/);
    expect((screen.getByRole('button', { name: 'Rückgängig' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('add button raises focusNewRow for the grid', () => {
    renderScreen(fakeApi());
    expect(screen.getByTestId('list').getAttribute('data-focus')).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: '+ Buchung' }));
    expect(screen.getByTestId('list').getAttribute('data-focus')).toBe('1');
  });
});

test('a created booking in another month also shows the hint', async () => {
  const api = fakeApi();
  const { onMonthHint } = renderScreen(api);
  fireEvent.click(screen.getByRole('button', { name: 'stub-create-move' }));
  expect(onMonthHint).toHaveBeenCalledWith('2026-07');
  expect(await screen.findByText('Buchung nach Juli 2026 verschoben')).toBeTruthy();
});
