import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useAppendedRow } from '../../src/renderer/src/ledger/useAppendedRow';
import { mkTx } from './fixtures';

test('the appended booking gets the focus once it is loaded, and the append resolves with its row', async () => {
  const focusRow = vi.fn();
  const createBlank = vi.fn(() => Promise.resolve(42));
  const first = mkTx({ id: 1 });
  const { result, rerender } = renderHook(
    ({ txs }) => useAppendedRow({ transactions: txs, createBlank, focusRow }),
    { initialProps: { txs: [first] } },
  );
  let appended!: Promise<number | undefined>;
  act(() => { appended = result.current(); });
  await act(async () => {});
  rerender({ txs: [first, mkTx({ id: 42 })] });
  expect(focusRow).toHaveBeenCalledWith(1);
  await expect(appended).resolves.toBe(1);
});

test('the focusNewRow counter appends once per change and ignores the mount value', async () => {
  const createBlank = vi.fn(() => Promise.resolve(undefined));
  const focusRow = vi.fn();
  const { rerender } = renderHook(
    ({ counter }) => useAppendedRow({ transactions: [], focusNewRow: counter, createBlank, focusRow }),
    { initialProps: { counter: 3 } },
  );
  expect(createBlank).not.toHaveBeenCalled();
  rerender({ counter: 4 });
  await act(async () => {});
  expect(createBlank).toHaveBeenCalledTimes(1);
});

test('an append that created nothing resolves undefined', async () => {
  const createBlank = vi.fn(() => Promise.resolve(undefined));
  const focusRow = vi.fn();
  const { result } = renderHook(() => useAppendedRow({ transactions: [], createBlank, focusRow }));
  await expect(result.current()).resolves.toBeUndefined();
  expect(focusRow).not.toHaveBeenCalled();
});
