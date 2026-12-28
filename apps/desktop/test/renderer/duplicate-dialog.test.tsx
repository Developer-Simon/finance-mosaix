import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { DuplicateChoice, DuplicatePreview, Transaction } from '@mosaix/core';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ApiError } from '../../src/renderer/src/api/client';
import { DuplicateDialog } from '../../src/renderer/src/ledger/DuplicateDialog';
import { LEBENSMITTEL, lk, mkTx } from './fixtures';

const a = mkTx({ id: 1, date: '2026-05-31', accountId: 1, text: 'Einkauf', excelNr: 14, lines: [{ amountCents: -5000, categoryId: LEBENSMITTEL }] });
const b = mkTx({ id: 2, date: '2026-06-02', accountId: 1, text: 'REWE', lines: [{ amountCents: -4990 }] });

const preview = (over: Partial<DuplicatePreview> = {}, first = a, second = b): DuplicatePreview => ({
  block: null, grouped: false, fixed: null, preset: { date: 1, account: 1, amount: 1, text: 0, category: 0 },
  sides: [{ transaction: first, statement: false }, { transaction: second, statement: true }], ...over,
});

type Merge = (ids: [number, number], choice: DuplicateChoice, date: string) => Promise<void>;

function setup(over: { check?: DuplicatePreview; second?: Transaction | null; onMerge?: Merge; candidates?: Transaction[] } = {}) {
  const api = {
    duplicateCheck: vi.fn(async (_ids: [number, number]) => over.check ?? preview()),
    duplicateCandidates: vi.fn(async (_id: number) => over.candidates ?? [b]),
    transactions: vi.fn(async (_query: { q?: string }): Promise<Transaction[]> => [a, b]),
  };
  const onMerge = vi.fn<Merge>(over.onMerge ?? (async () => {}));
  const onClose = vi.fn();
  render(<DuplicateDialog open api={api as unknown as LedgerApi} lookups={lk} first={a} second={over.second === undefined ? b : over.second} onMerge={onMerge} onClose={onClose} />);
  return { api, onMerge, onClose };
}
const confirmButton = () => screen.findByRole('button', { name: 'Zusammenführen' });
const group = (name: string) => screen.findByRole('radiogroup', { name });
const checked = (el: HTMLElement) => within(el).getAllByRole('radio').map((r) => (r as HTMLInputElement).checked);

afterEach(() => {
  vi.useRealTimers();
});

describe('compare', () => {
  test('shows both origins, the preset and equal values once', async () => {
    const { api } = setup();
    expect(checked(await group('Datum'))).toEqual([false, true]);
    expect(checked(await group('Text'))).toEqual([true, false]);
    expect(api.duplicateCheck).toHaveBeenCalledWith([1, 2]);
    expect(screen.getByText('Excel Nr. 14')).toBeTruthy();
    expect(screen.getByText('Auszug')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Konto' })).toBeNull();
    expect(screen.getAllByText('Haushalt')).toHaveLength(1);
    expect(screen.getByText('31.05.2026')).toBeTruthy();
    expect(screen.getByText('02.06.2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Andere Buchung wählen' })).toBeNull();
  });

  test('passes the chosen values and the chosen date', async () => {
    const { onMerge } = setup();
    fireEvent.click(within(await group('Datum')).getAllByRole('radio')[0]!);
    fireEvent.click(await confirmButton());
    await waitFor(() => expect(onMerge).toHaveBeenCalledWith([1, 2], { date: 0, account: 1, amount: 1, text: 0, category: 0 }, '2026-05-31'));
  });

  test('a split is one choice for amount and category', async () => {
    const split = mkTx({ ...a, totalCents: -5000, lines: [{ amountCents: -3000, categoryId: LEBENSMITTEL }, { amountCents: -2000 }] });
    const { onMerge } = setup({ check: preview({ grouped: true, preset: { date: 1, account: 1, amount: 1, text: 0, category: 1 } }, split) });
    const both = await group('Betrag und Aufteilung');
    expect(within(both).getByText(/30,00/)).toBeTruthy();
    expect(within(both).getByText(/20,00/)).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Kategorie' })).toBeNull();
    fireEvent.click(within(both).getAllByRole('radio')[0]!);
    fireEvent.click(await confirmButton());
    await waitFor(() => expect(onMerge).toHaveBeenCalledWith([1, 2], { date: 1, account: 1, amount: 0, text: 0, category: 0 }, '2026-06-02'));
  });

  test('fixed values are locked and explained', async () => {
    setup({ check: preview({ fixed: { side: 0, reason: 'linked' }, preset: { date: 1, account: 1, amount: 0, text: 0, category: 0 } }) });
    for (const name of ['Betrag', 'Kategorie']) {
      expect(within(await group(name)).getAllByRole('radio').every((r) => (r as HTMLInputElement).disabled)).toBe(true);
    }
    expect(screen.getByText(/weil eine Gegenbuchung daran hängt/)).toBeTruthy();
  });

  test('a block shows the reason and no merge button', async () => {
    setup({ check: preview({ block: 'transfer_pair' }) });
    expect(await screen.findByText('Die Buchungen sind die zwei Seiten eines Übertrags.')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zusammenführen' })).toBeNull();
  });

  test('a double click merges once', async () => {
    let done = () => {};
    const { onMerge } = setup({ onMerge: () => new Promise<void>((resolve) => { done = resolve; }) });
    const button = await confirmButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onMerge).toHaveBeenCalledTimes(1);
    await act(async () => done());
  });

  test('a failed merge stays open, names the error and can be repeated', async () => {
    const { onClose } = setup({ onMerge: async () => { throw new ApiError(409, 'cannot_merge', 'x'); } });
    fireEvent.click(await confirmButton());
    expect((await screen.findByRole('alert')).textContent).toContain('Diese Buchungen lassen sich nicht zusammenführen.');
    expect(((await confirmButton()) as HTMLButtonElement).disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('search', () => {
  test('lists similar bookings, opens the comparison and goes back', async () => {
    const { api } = setup({ second: null });
    expect(api.duplicateCandidates).toHaveBeenCalledWith(1);
    expect(await screen.findByText(/02\.06\.2026 · Haushalt/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /REWE/ }));
    await group('Datum');
    expect(api.duplicateCheck).toHaveBeenCalledWith([1, 2]);
    fireEvent.click(screen.getByRole('button', { name: 'Andere Buchung wählen' }));
    expect(await screen.findByRole('button', { name: /REWE/ })).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  test('says when nothing similar exists', async () => {
    setup({ second: null, candidates: [] });
    expect(await screen.findByText(/Keine Buchung mit gleichem Betrag/)).toBeTruthy();
  });

  test('searches after the debounce, leaves out the booking itself and drops older answers', async () => {
    vi.useFakeTimers();
    const { api } = setup({ second: null, candidates: [] });
    const input = screen.getByRole('searchbox', { name: 'Zweite Buchung' });
    let older: (txs: Transaction[]) => void = () => {};
    api.transactions.mockImplementationOnce(() => new Promise((resolve) => { older = resolve; }));
    fireEvent.change(input, { target: { value: 'alt' } });
    expect(api.transactions).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(200); });
    fireEvent.change(input, { target: { value: 'neu' } });
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(api.transactions).toHaveBeenLastCalledWith({ q: 'neu' });
    await act(async () => older([mkTx({ id: 9, text: 'Veraltet' })]));
    expect(screen.getByRole('button', { name: /REWE/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Einkauf/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Veraltet/ })).toBeNull();
  });
});
