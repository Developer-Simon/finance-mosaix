import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { ApiError } from '../../src/renderer/src/api/client';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { useLedger } from '../../src/renderer/src/ledger/useLedger';

const fakeLedger = (over: Partial<LedgerApi> = {}): LedgerApi => ({
  accounts: vi.fn().mockResolvedValue([{ id: 1, name: 'Giro', archived: false }]),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  mergeAccount: vi.fn(),
  categories: vi.fn().mockResolvedValue([]),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  mergeCategory: vi.fn(),
  deleteCategory: vi.fn(),
  transactions: vi.fn().mockResolvedValue([]),
  batch: vi.fn().mockResolvedValue({ created: [5], updated: [], deleted: [], canUndo: true, canRedo: false }),
  undo: vi.fn(),
  redo: vi.fn(),
  history: vi.fn().mockResolvedValue({ canUndo: false, canRedo: false }),
  combineCheck: vi.fn(),
  combine: vi.fn(),
  separate: vi.fn(),
  duplicateCheck: vi.fn(),
  duplicateCandidates: vi.fn(),
  mergeDuplicate: vi.fn(),
  interestChoice: vi.fn(),
  setInterest: vi.fn().mockResolvedValue({ canUndo: true, canRedo: false }),
  transferCategory: vi.fn(),
  setTransferCategory: vi.fn(),
  suggestionRules: vi.fn(),
  createSuggestionRule: vi.fn(),
  updateSuggestionRule: vi.fn(),
  deleteSuggestionRule: vi.fn(),
  disableSuggestions: vi.fn(),
  ...over,
});

test('loads accounts, categories, transactions and history', async () => {
  const api = fakeLedger();
  const { result } = renderHook(() => useLedger(api, '2026-06', ''));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.accounts).toEqual([{ id: 1, name: 'Giro', archived: false }]);
  expect(api.transactions).toHaveBeenCalledWith({ month: '2026-06', q: '' });
  expect(api.history).toHaveBeenCalled();
});

test('apply batches and reloads the month, history comes from the batch', async () => {
  const api = fakeLedger();
  const { result } = renderHook(() => useLedger(api, '2026-06', ''));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let res: unknown;
  await act(async () => {
    res = await result.current.apply([{ type: 'delete', id: 3 }]);
  });
  expect(api.batch).toHaveBeenCalledWith([{ type: 'delete', id: 3 }]);
  expect(api.transactions).toHaveBeenCalledTimes(2);
  expect(result.current.history).toEqual({ canUndo: true, canRedo: false });
  expect(res).toMatchObject({ created: [5] });
});

test('setInterest takes the history of the answer and reloads the month', async () => {
  const api = fakeLedger();
  const { result } = renderHook(() => useLedger(api, '2026-06', ''));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => {
    await result.current.setInterest(7, 2);
  });
  expect(api.setInterest).toHaveBeenCalledWith(7, 2);
  expect(result.current.history).toEqual({ canUndo: true, canRedo: false });
  expect(api.transactions).toHaveBeenCalledTimes(2);
});

test('ApiError sets the error, returns null and still reloads the month', async () => {
  const api = fakeLedger({ batch: vi.fn().mockRejectedValue(new ApiError(400, 'invalid_amount', 'Betrag ungültig')) });
  const { result } = renderHook(() => useLedger(api, '2026-06', ''));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  let res: unknown = 'unset';
  await act(async () => {
    res = await result.current.apply([{ type: 'delete', id: 3 }]);
  });
  expect(res).toBeNull();
  expect(result.current.error).toContain('Betrag ungültig');
  expect(api.transactions).toHaveBeenCalledTimes(2);
});

test('changing the month loads that month', async () => {
  const api = fakeLedger();
  const { result, rerender } = renderHook(({ month }) => useLedger(api, month, ''), { initialProps: { month: '2026-06' } });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ month: '2026-07' });
  await waitFor(() => expect(api.transactions).toHaveBeenLastCalledWith({ month: '2026-07', q: '' }));
});
