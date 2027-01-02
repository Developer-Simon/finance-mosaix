import { setLocale } from '../../src/renderer/src/i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { LedgerOp, Transaction } from '@mosaix/core';
import { LedgerScreen } from '../../src/renderer/src/ledger/LedgerScreen';
import { ApiError } from '../../src/renderer/src/api/client';
import { accounts, cats, mkTx } from './fixtures';

vi.mock('../../src/renderer/src/ledger/ListGrid', async () => {
  const { createElement } = await import('react');
  type Props = {
    transactions: Transaction[];
    focusNewRow?: number;
    selectTx?: { id: number; n: number };
    onOps(ops: LedgerOp[], info: { skipped: number }): void;
    onSelectionChange(info: { rows: number[]; amountCents: number | null }): void;
    onRowMenu(row: number, at: { x: number; y: number }): void;
    onOpenSplit(tx: Transaction): void;
  };
  return {
    ListGrid: (props: Props) =>
      createElement('div', { 'data-testid': 'list', 'data-focus': props.focusNewRow ?? '', 'data-select': props.selectTx ? `${props.selectTx.id}:${props.selectTx.n}` : '' },
        createElement('button', { onClick: () => props.onRowMenu(1, { x: 120, y: 80 }) }, 'stub-context'),
        createElement('button', { onClick: () => props.onSelectionChange({ rows: [0, 1], amountCents: -150 }) }, 'stub-select-two'),
        createElement('button', { onClick: () => props.onOps([], { skipped: 2 }) }, 'stub-skipped'),
        createElement('button', {
          onClick: () => props.onOps([{ type: 'update', id: 1, input: { date: '2026-07-03', accountId: 1, text: '', lines: [] } }], { skipped: 0 }),
        }, 'stub-move'),
        createElement('button', { onClick: () => props.onSelectionChange({ rows: [0], amountCents: 500 }) }, 'stub-select'),
        createElement('button', { onClick: () => props.onOpenSplit(props.transactions[0]!) }, 'stub-split'),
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
    createAccount: vi.fn(async (input: { name: string }) => ({ id: 9, name: input.name, archived: false })),
    undo: vi.fn(), redo: vi.fn(),
    combineCheck: vi.fn(async () => ({ combine: null, separate: 'hidden' })),
    interestChoice: vi.fn(async () => ({ allowed: false, mark: null, accounts: [] })),
    combine: vi.fn(async () => ({ created: [], updated: [1], deleted: [2], canUndo: true, canRedo: false })),
    separate: vi.fn(),
    duplicateCandidates: vi.fn(async () => []),
    duplicateCheck: vi.fn(async (ids: [number, number]) => ({
      block: null, grouped: false, fixed: null, preset: { date: 0, account: 0, amount: 0, text: 0, category: 0 },
      sides: ids.map((id) => ({ transaction: { ...txs.find((tx) => tx.id === id)!, date: id === 1 ? '2026-07-02' : '2026-06-03' }, statement: false })),
    })),
    mergeDuplicate: vi.fn(async () => ({ created: [], updated: [1], deleted: [2], canUndo: true, canRedo: false })),
  };
  return api as unknown as LedgerApi & typeof api;
}

/** Kontostand-API für den Dialog „Konten“; nur beim Öffnen gebraucht. */
function balancesFake(): BalancesApi {
  return {
    bankAccounts: vi.fn(async () => []),
    createBankAccount: vi.fn(),
    updateBankAccount: vi.fn(),
    deleteBankAccount: vi.fn(),
    orderBankAccounts: vi.fn(async () => []),
  } as unknown as BalancesApi;
}

function renderScreen(api: LedgerApi, onMonthHint = vi.fn()) {
  render(<LedgerScreen api={api} bookId="privat" balances={balancesFake} month="2026-06" onMonthHint={onMonthHint} />);
  return { onMonthHint };
}

beforeEach(() => {
  localStorage.clear();
});

describe('LedgerScreen', () => {
  test('switches between list and matrix and remembers the choice', () => {
    const { unmount } = render(<LedgerScreen api={fakeApi()} bookId="privat" balances={balancesFake} month="2026-06" onMonthHint={vi.fn()} />);
    expect(screen.getByTestId('list')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Monatsmatrix' }));
    expect(screen.getByTestId('matrix')).toBeTruthy();
    expect(localStorage.getItem('mosaix.ledgerView')).toBe('matrix');
    unmount();

    render(<LedgerScreen api={fakeApi()} bookId="privat" balances={balancesFake} month="2026-06" onMonthHint={vi.fn()} />);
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

  test('combining calls the API, reloads and selects the remaining booking', async () => {
    const api = fakeApi();
    renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-select-two' }));
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Zusammenrechnen/ }));
    await waitFor(() => expect(api.combine).toHaveBeenCalledWith([1, 2]));
    await waitFor(() => expect(screen.getByTestId('list').getAttribute('data-select')).toBe('1:1'));
    expect(api.transactions.mock.calls.length).toBeGreaterThan(1);
  });

  test('a failed combine shows the message', async () => {
    const api = fakeApi();
    api.combine.mockRejectedValueOnce(new ApiError(409, 'cannot_combine', 'Diese Buchungen lassen sich nicht zusammenrechnen oder trennen.'));
    renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-select-two' }));
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Zusammenrechnen/ }));
    expect(await screen.findByText('Diese Buchungen lassen sich nicht zusammenrechnen oder trennen.')).toBeTruthy();
  });

  test('combining closes an open split panel', async () => {
    const api = fakeApi();
    renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-split' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'stub-select-two' }));
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Zusammenrechnen/ }));
    await waitFor(() => expect(api.combine).toHaveBeenCalledWith([1, 2]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('add button raises focusNewRow for the grid', () => {
    renderScreen(fakeApi());
    expect(screen.getByTestId('list').getAttribute('data-focus')).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: 'Buchung' }));
    expect(screen.getByTestId('list').getAttribute('data-focus')).toBe('1');
  });
});

describe('manage accounts', () => {
  test('manage accounts opens the shared dialog and reloads after a change', async () => {
    const api = fakeApi();
    render(<LedgerScreen api={api} bookId="privat" balances={balancesFake} month="2026-06" onMonthHint={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Konten verwalten' }));
    const dialog = await screen.findByRole('dialog', { name: 'Konten' });
    const before = api.accounts.mock.calls.length;

    const form = within(dialog).getByRole('form', { name: 'Neues Konto' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Name' }), { target: { value: 'Sparkonto' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(api.createAccount).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sparkonto' })));
    await waitFor(() => expect(api.accounts.mock.calls.length).toBeGreaterThan(before));
  });
});

describe('notices fade out', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('a notice is marked leaving after NOTICE_MS and removed 150 ms later', async () => {
    vi.useFakeTimers();
    renderScreen(fakeApi());
    fireEvent.click(screen.getByRole('button', { name: 'stub-skipped' }));
    expect(screen.getByText('2 Zellen nicht übernommen').className).toBe('ledger-notice');

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('2 Zellen nicht übernommen').className).toBe('ledger-notice leaving');

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByText('2 Zellen nicht übernommen')).toBeNull();
  });

  test('a new notice replaces a fading one at once', async () => {
    vi.useFakeTimers();
    renderScreen(fakeApi());
    fireEvent.click(screen.getByRole('button', { name: 'stub-skipped' }));
    await act(async () => {
      vi.advanceTimersByTime(4050);
    });
    expect(screen.getByText('2 Zellen nicht übernommen').className).toBe('ledger-notice leaving');

    fireEvent.click(screen.getByRole('button', { name: 'stub-move' }));
    const notices = document.querySelectorAll('.ledger-notice');
    expect(notices.length).toBe(1);
    expect(notices[0]?.textContent).toBe('Buchung nach Juli 2026 verschoben');
    expect(notices[0]?.className).toBe('ledger-notice');
  });
});

test('a created booking in another month also shows the hint', async () => {
  const api = fakeApi();
  const { onMonthHint } = renderScreen(api);
  fireEvent.click(screen.getByRole('button', { name: 'stub-create-move' }));
  expect(onMonthHint).toHaveBeenCalledWith('2026-07');
  expect(await screen.findByText('Buchung nach Juli 2026 verschoben')).toBeTruthy();
});

describe('row menu', () => {
  async function openRowMenu(api: LedgerApi) {
    renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
  }

  test('right click opens the menu with the four entries', async () => {
    await openRowMenu(fakeApi());
    const menu = screen.getByRole('menu');
    expect(menu.style.position).toBe('fixed');
    expect(screen.getByRole('menuitem', { name: 'Aufteilen …' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Duplizieren' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'In Monat verschieben …' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Löschen' }).className).toContain('danger');
  });

  test('duplicate sends one batch with a create and closes the menu', async () => {
    const api = fakeApi();
    await openRowMenu(api);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplizieren' }));
    expect(api.batch).toHaveBeenCalledTimes(1);
    const [ops] = api.batch.mock.calls[0] as [LedgerOp[]];
    expect(ops).toHaveLength(1);
    expect(ops[0]!.type).toBe('create');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  test('move shows the month grid and a click sends an update into that month', async () => {
    const api = fakeApi();
    const onMonthHint = vi.fn();
    renderScreen(api, onMonthHint);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'In Monat verschieben …' }));
    fireEvent.click(screen.getByRole('button', { name: 'Februar 2026' }));
    expect(api.batch).toHaveBeenCalledTimes(1);
    const [ops] = api.batch.mock.calls[0] as [LedgerOp[]];
    expect(ops[0]).toMatchObject({ type: 'update', id: 2, input: { date: '2026-02-03' } });
    expect(onMonthHint).toHaveBeenCalledWith('2026-02');
  });

  test('delete sends one batch with a delete for the clicked row', async () => {
    const api = fakeApi();
    await openRowMenu(api);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Löschen' }));
    expect(api.batch).toHaveBeenCalledTimes(1);
    expect((api.batch.mock.calls[0] as [LedgerOp[]])[0]).toEqual([{ type: 'delete', id: 2 }]);
  });

  test('with several rows selected, split and move are disabled and delete covers all', async () => {
    const api = fakeApi();
    renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-select-two' }));
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    expect((screen.getByRole('menuitem', { name: 'Aufteilen …' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('menuitem', { name: 'In Monat verschieben …' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Löschen' }));
    expect((api.batch.mock.calls[0] as [LedgerOp[]])[0]).toEqual([{ type: 'delete', id: 1 }, { type: 'delete', id: 2 }]);
  });

  test('escape closes the menu', async () => {
    await openRowMenu(fakeApi());
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  test('opening focuses the first entry and arrow down moves to the next', async () => {
    await openRowMenu(fakeApi());
    const split = screen.getByRole('menuitem', { name: 'Aufteilen …' });
    expect(document.activeElement).toBe(split);
    fireEvent.keyDown(split, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Als doppelt zusammenführen …' }));
  });

  test('escape returns focus to the element that had it before the menu opened', async () => {
    renderScreen(fakeApi());
    await screen.findByText(/2 Buchungen/);
    const trigger = screen.getByRole('button', { name: 'stub-context' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Aufteilen …' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
  });

  async function openMerge(api: ReturnType<typeof fakeApi>) {
    const hint = renderScreen(api);
    await screen.findByText(/2 Buchungen/);
    fireEvent.click(screen.getByRole('button', { name: 'stub-select-two' }));
    fireEvent.click(screen.getByRole('button', { name: 'stub-context' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Als doppelt zusammenführen …' }));
    return hint;
  }

  test('merging a duplicate puts the clicked booking first, closes the dialog and selects the rest', async () => {
    const api = fakeApi();
    const { onMonthHint } = await openMerge(api);
    // Zeile 1 (Buchung 2) wurde angeklickt.
    await waitFor(() => expect(api.duplicateCheck).toHaveBeenCalledWith([2, 1]));
    fireEvent.click(await screen.findByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(api.mergeDuplicate).toHaveBeenCalledWith([2, 1], { date: 0, account: 0, amount: 0, text: 0, category: 0 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('list').getAttribute('data-select')).toBe('1:1');
    expect(onMonthHint).not.toHaveBeenCalled();
  });

  test('a merge into another month is announced after it succeeded', async () => {
    const api = fakeApi();
    const { onMonthHint } = await openMerge(api);
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Datum' })).getAllByRole('radio')[1]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(onMonthHint).toHaveBeenCalledWith('2026-07'));
    expect(await screen.findByText('Buchung nach Juli 2026 verschoben')).toBeTruthy();
  });

  test('a failed merge shows the message in the dialog, reloads and announces nothing', async () => {
    const api = fakeApi();
    api.mergeDuplicate.mockRejectedValueOnce(new ApiError(404, 'not_found', 'Die Buchung wurde nicht gefunden.'));
    const { onMonthHint } = await openMerge(api);
    const loads = api.transactions.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: 'Zusammenführen' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' })).toBeTruthy();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(api.transactions.mock.calls.length).toBeGreaterThan(loads);
    expect(onMonthHint).not.toHaveBeenCalled();
  });
});

describe('LedgerScreen: Sprung aus dem Assistenten', () => {
  type Jump = { n: number; kind: 'show'; id: number } | { n: number; kind: 'merge'; ids: [number, number] } | null;

  function renderJump(api: LedgerApi, jump: Jump, onJumped = vi.fn()) {
    const props = { api, bookId: 'privat', balances: balancesFake, month: '2026-06', onMonthHint: vi.fn(), onJumped };
    const view = render(<LedgerScreen {...props} jump={jump} />);
    return { ...view, onJumped, rerenderJump: (next: Jump) => view.rerender(<LedgerScreen {...props} jump={next} />) };
  }

  test('show wechselt aus der Matrix in die Liste, merkt die Ansicht und markiert die Buchung', async () => {
    localStorage.setItem('mosaix.ledgerView', 'matrix');
    const api = fakeApi();
    const { onJumped, rerenderJump } = renderJump(api, null);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Miete' } });
    rerenderJump({ n: 1, kind: 'show', id: 2 });
    await waitFor(() => expect(screen.getByTestId('list').getAttribute('data-select')).toBe('2:1'));
    expect(onJumped).toHaveBeenCalled();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(localStorage.getItem('mosaix.ledgerView')).toBe('matrix');
  });

  test('merge öffnet den Dialog mit beiden Buchungen in der Reihenfolge der Ids', async () => {
    const api = fakeApi();
    renderJump(api, { n: 1, kind: 'merge', ids: [2, 1] });
    await waitFor(() => expect(api.duplicateCheck).toHaveBeenCalledWith([2, 1]));
    fireEvent.click(await screen.findByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(api.mergeDuplicate).toHaveBeenCalledWith([2, 1], expect.anything()));
  });

  test('ein Fehler beim Laden erscheint als Hinweis', async () => {
    const api = fakeApi();
    api.duplicateCheck.mockRejectedValueOnce(new ApiError(404, 'not_found', 'Die Buchung wurde nicht gefunden.'));
    renderJump(api, { n: 1, kind: 'merge', ids: [2, 1] });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Die Buchung wurde nicht gefunden.'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('jeder Sprung wirkt nur einmal', async () => {
    const api = fakeApi();
    const { onJumped, rerenderJump } = renderJump(api, { n: 1, kind: 'merge', ids: [2, 1] });
    await screen.findByRole('dialog');
    // Der Dialog lädt seine Vorschau selbst; danach darf der Sprung nichts mehr auslösen.
    const calls = api.duplicateCheck.mock.calls.length;
    rerenderJump({ n: 1, kind: 'merge', ids: [2, 1] });
    rerenderJump(null);
    expect(api.duplicateCheck).toHaveBeenCalledTimes(calls);
    expect(onJumped).toHaveBeenCalledTimes(1);
  });
});

test('undo and redo name the keys in the chosen language', async () => {
  setLocale('en');
  renderScreen(fakeApi());
  expect((await screen.findByRole('button', { name: 'Undo' })).getAttribute('title')).toBe('Undo (Ctrl+Z)');
  expect(screen.getByRole('button', { name: 'Redo' }).getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');
});
