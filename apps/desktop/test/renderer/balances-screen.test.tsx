import { setLocale } from '../../src/renderer/src/i18n';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BalanceGroup, BalanceReport, BankRow } from '@mosaix/core';
import { describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import { ApiError } from '../../src/renderer/src/api/client';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { BalancesScreen } from '../../src/renderer/src/balances/BalancesScreen';
import { AssistantContext, type AssistantLink } from '../../src/renderer/src/assistant/AssistantContext';

const GIRO_ROWS = [
  { bankAccountId: 1, name: 'Girokonto', kind: 'giro' as const, cents: 123456, expression: null, source: 'excel' as const },
  { bankAccountId: 2, name: 'Tagesgeld', kind: 'savings' as const, cents: 50000, expression: null, source: 'manual' as const },
];

/** Bericht mit einer Gruppe „Giro“: Bank 1.734,56 € gegen Buchungen 1.700,00 € = 34,56 € Differenz. */
function report(month: string, overrides: Partial<BalanceReport> = {}): BalanceReport {
  return {
    month,
    groups: [{
      accountId: 1,
      name: 'Giro',
      rows: GIRO_ROWS,
      recorded: 2,
      expected: 2,
      bankCents: 173456,
      bookedCents: 170000,
      diffCents: 3456,
      correction: null,
    }],
    unassigned: [],
    total: { recorded: 2, expected: 2, bankCents: 173456, bookedCents: 170000, diffCents: 3456 },
    splitMonth: '2026-01',
    perAccount: true,
    canSplit: true,
    jump: null,
    pending: [],
    correctionCategoryId: null,
    ...overrides,
  } as BalanceReport;
}

function fakeBalances(reports: Partial<BalanceReport>[] = [{}]) {
  let call = 0;
  const api = {
    report: vi.fn(async (month: string) => {
      const next = reports[Math.min(call, reports.length - 1)] ?? {};
      call += 1;
      return report(month, next);
    }),
    setBalance: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  return api as typeof api & BalancesApi;
}

function fakeLedger(): LedgerApi {
  return {
    history: vi.fn(async () => ({ canUndo: false, canRedo: false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  } as unknown as LedgerApi;
}

function renderScreen(api: BalancesApi, month = '2026-06', extra: Partial<Parameters<typeof BalancesScreen>[0]> = {}, assistant: AssistantLink | null = null) {
  const registerActions = vi.fn();
  const ledger = fakeLedger();
  const view = render(
    <AssistantContext.Provider value={assistant}>
      <BalancesScreen
        api={api}
        ledger={ledger}
        month={month}
        registerActions={registerActions}
        onOpenLedger={() => {}}
        onOpenImport={() => {}}
        {...extra}
      />
    </AssistantContext.Provider>,
  );
  return { ...view, registerActions, ledger };
}

function assistantLink(over: Partial<AssistantLink> = {}): AssistantLink {
  return { suggestions: new Map(), rows: 'all', replaceRules: false, setStep: vi.fn(), setReview: vi.fn(), askBalance: vi.fn(), ...over };
}

const ASK = 'Mit Assistent klären';

describe('Kontostände', () => {
  test('shows groups, sources, difference and total', async () => {
    renderScreen(fakeBalances());
    const table = await screen.findByRole('table');
    const text = table.textContent ?? '';
    expect(text).toContain('Giro');
    expect(text).toContain('Girokonto');
    expect(within(table).getByText('Excel')).toBeTruthy();
    expect(within(table).getByText('Hand')).toBeTruthy();
    expect(text).toContain('1.734,56 €');
    expect(text).toContain('1.700,00 €');
    expect(text).toContain('34,56 €');
    expect(within(table).getByText('Gesamt')).toBeTruthy();
  });

  test('an incomplete month shows "3 von 4 erfasst" instead of a difference', async () => {
    const incomplete = {
      groups: [{ ...report('2026-06').groups[0]!, recorded: 3, expected: 4, diffCents: null }],
      total: { recorded: 3, expected: 4, bankCents: 173456, bookedCents: 170000, diffCents: null },
    };
    renderScreen(fakeBalances([incomplete]));
    await screen.findByRole('table');
    expect(screen.getAllByText('3 von 4 erfasst').length).toBeGreaterThan(0);
    expect(screen.queryByText('34,56 €')).toBeNull();
  });

  test('entering an expression saves it, Escape discards it', async () => {
    const user = userEvent.setup();
    const api = fakeBalances();
    renderScreen(api);
    await user.click(await screen.findByRole('button', { name: 'Girokonto' }));
    const input = screen.getByRole('textbox', { name: 'Girokonto' });
    await user.clear(input);
    await user.type(input, '100+50{Enter}');
    await waitFor(() => expect(api.setBalance).toHaveBeenCalledWith('2026-06', 1, '100+50'));
    expect(screen.queryByRole('textbox', { name: 'Girokonto' })).toBeNull();

    api.setBalance.mockClear();
    await user.click(screen.getByRole('button', { name: 'Girokonto' }));
    await user.type(screen.getByRole('textbox', { name: 'Girokonto' }), '999{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Girokonto' })).toBeNull();
    expect(api.setBalance).not.toHaveBeenCalled();
  });

  test('a rejected input keeps the editor open and shows the error', async () => {
    const user = userEvent.setup();
    const api = fakeBalances();
    api.setBalance.mockRejectedValueOnce(new ApiError(400, 'invalid_amount', 'bad'));
    renderScreen(api);
    await user.click(await screen.findByRole('button', { name: 'Girokonto' }));
    const input = screen.getByRole('textbox', { name: 'Girokonto' });
    await user.clear(input);
    await user.type(input, 'abc{Enter}');
    expect(await screen.findByText('Der Betrag ist ungültig.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Girokonto' })).toBeTruthy();
  });

  test('a late answer for the old month is ignored', async () => {
    const pending: Record<string, (value: BalanceReport) => void> = {};
    const api = {
      report: vi.fn((month: string) => new Promise<BalanceReport>((resolve) => { pending[month] = resolve; })),
      setBalance: vi.fn(),
    } as unknown as BalancesApi;
    const ledger = fakeLedger();
    const view = render(
      <BalancesScreen api={api} ledger={ledger} month="2026-05" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    view.rerender(
      <BalancesScreen api={api} ledger={ledger} month="2026-06" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    await act(async () => {
      pending['2026-06']!(report('2026-06', { total: { recorded: 2, expected: 2, bankCents: 1, bookedCents: 1, diffCents: 0 } }));
    });
    await act(async () => {
      pending['2026-05']!(report('2026-05', { total: { recorded: 2, expected: 2, bankCents: 999999, bookedCents: 1, diffCents: 999998 } }));
    });
    expect(screen.getByRole('table').textContent).not.toContain('9.999,99 €');
    expect(screen.getByRole('table').textContent).toContain('0,01 €');
  });

  test('the previous month stays on screen while the next one loads', async () => {
    const pending: Record<string, (value: BalanceReport) => void> = {};
    const api = {
      report: vi.fn((month: string) => (month === '2026-05'
        ? Promise.resolve(report(month))
        : new Promise<BalanceReport>((resolve) => { pending[month] = resolve; }))),
      setBalance: vi.fn(),
    } as unknown as BalancesApi;
    const ledger = fakeLedger();
    const view = render(
      <BalancesScreen api={api} ledger={ledger} month="2026-05" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    const table = await screen.findByRole('table');
    view.rerender(
      <BalancesScreen api={api} ledger={ledger} month="2026-06" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    // Kein Leeren und Neuaufbauen: dieselbe Tabelle bleibt stehen, bis der neue Monat da ist.
    expect(screen.getByRole('table')).toBe(table);
    await act(async () => {
      pending['2026-06']!(report('2026-06'));
    });
    expect(screen.getByRole('table')).toBe(table);
  });

  test('hints for a jump and an open correction', async () => {
    const api = fakeBalances([{
      jump: { cents: 5000, accountName: 'Giro' },
      pending: [{ transactionId: 7, date: '2026-06-30', accountId: 1, cents: -2000 }],
    }]);
    renderScreen(api);
    expect(await screen.findByText('Excel beginnt den Juni 2026 mit 50,00 € mehr als das Ende des Vormonats.')).toBeTruthy();
    expect(screen.getByText('Korrektur vom 30.06.2026 (-20,00 €) fehlt noch in Excel.')).toBeTruthy();
  });

  test('undo from the shell shortcut reloads the report', async () => {
    const api = fakeBalances();
    const { registerActions, ledger } = renderScreen(api);
    await screen.findByRole('table');
    const actions = registerActions.mock.calls.map((c) => c[0]).filter((a) => a !== null).at(-1) as { undo(): void };
    expect(api.report).toHaveBeenCalledTimes(1);
    await act(async () => {
      actions.undo();
    });
    await waitFor(() => expect(ledger.undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.report).toHaveBeenCalledTimes(2));
  });

  test('without a bank account the empty state offers to create one', async () => {
    renderScreen(fakeBalances([{ groups: [], total: { recorded: 0, expected: 0, bankCents: 0, bookedCents: 0, diffCents: null } }]));
    const create = await screen.findByRole('button', { name: 'Bankkonto anlegen' });
    expect(create.classList.contains('primary')).toBe(true);
  });

  test('the empty state suggests an import of any file', async () => {
    const user = userEvent.setup();
    const onOpenImport = vi.fn();
    renderScreen(
      fakeBalances([{ groups: [], total: { recorded: 0, expected: 0, bankCents: 0, bookedCents: 0, diffCents: null } }]),
      '2026-06',
      { onOpenImport },
    );
    await user.click(await screen.findByRole('button', { name: 'Datei importieren' }));
    expect(onOpenImport).toHaveBeenCalledTimes(1);
  });
});

describe('Kontostände: Konten verwalten', () => {
  test('manage accounts opens the shared dialog and reloads after a change', async () => {
    const user = userEvent.setup();
    const api = Object.assign(fakeBalances(), {
      bankAccounts: vi.fn(async () => []),
      createBankAccount: vi.fn(),
      updateBankAccount: vi.fn(),
      deleteBankAccount: vi.fn(),
      orderBankAccounts: vi.fn(async () => []),
    }) as BalancesApi;
    const ledger = Object.assign(fakeLedger(), {
      accounts: vi.fn(async () => []),
      createAccount: vi.fn(async (input: { name: string }) => ({ id: 9, name: input.name, archived: false })),
    }) as unknown as LedgerApi;
    render(
      <BalancesScreen api={api} ledger={ledger} month="2026-06" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );

    await user.click(await screen.findByRole('button', { name: 'Konten verwalten' }));
    const dialog = await screen.findByRole('dialog', { name: 'Konten' });
    const reports = vi.mocked(api.report).mock.calls.length;
    const form = within(dialog).getByRole('form', { name: 'Neues Konto' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Sparkonto');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(ledger.createAccount).toHaveBeenCalledTimes(1));
    // Änderung lädt den Kontostand-Bericht neu.
    await waitFor(() => expect(vi.mocked(api.report).mock.calls.length).toBeGreaterThan(reports));

    await user.click(within(dialog).getByRole('button', { name: 'Fertig' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Konten' })).toBeNull());
  });
});

describe('Kontostände: Auszug und Hinweise', () => {
  test('a statement difference offers take and keep', async () => {
    const user = userEvent.setup();
    const base = fakeBalances([{
      groups: [{
        accountId: 1, name: 'Giro', recorded: 2, expected: 2, bankCents: 173456, bookedCents: 170000, diffCents: 3456, correction: null,
        rows: [{ ...GIRO_ROWS[0]!, statementCents: 170000, source: 'statement' as const }, { ...GIRO_ROWS[1]!, statementCents: null }],
      }],
    }]);
    const api = Object.assign(base, {
      decideStatement: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    });
    renderScreen(api);

    expect(await screen.findByText('Laut Auszug 1.700,00 €')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Behalten' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(api.decideStatement).toHaveBeenCalledWith('2026-06', 1, true);
  });

  test('the split hint opens the split dialog', async () => {
    const user = userEvent.setup();
    const api = Object.assign(fakeBalances([{ needsSplit: true } as Partial<BalanceReport>]), {
      split: vi.fn(async () => ({ month: '2026-06', amounts: [], remainderAccountId: null })),
    });
    renderScreen(api);

    const hint = (await screen.findByText('Ein Buchungskonto fehlt in der Aufteilung des Anfangskapitals.')).closest('li') as HTMLElement;
    await user.click(within(hint).getByRole('button', { name: 'Neu aufteilen' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

describe('Kontostände: Ein Bankkonto je Konto', () => {
  /** Gruppe mit genau einem Bankkonto (Name „Girokonto“, Kontoname „Giro“). */
  function singleGroup(row: Partial<BankRow> = {}, name = 'Giro'): BalanceGroup {
    return {
      ...report('2026-06').groups[0]!,
      name,
      rows: [{ ...GIRO_ROWS[0]!, cents: 173456, statementCents: null, ...row }],
      recorded: 1,
      expected: 1,
    };
  }

  test('an account with one bank account is one row with input, source and difference', async () => {
    renderScreen(fakeBalances([{ groups: [singleGroup({ name: 'Giro' }, 'Giro')] }]));
    const table = await screen.findByRole('table');
    const line = table.querySelector('tr.balances-single') as HTMLElement;
    expect(line).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'Giro' })).toBeTruthy();
    expect(within(line).getByText('1.734,56 €')).toBeTruthy();
    expect(within(line).getByText('Excel')).toBeTruthy();
    expect(within(line).getByText('1.700,00 €')).toBeTruthy();
    expect(within(line).getByText('34,56 €')).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'Abgleichen' })).toBeTruthy();
  });

  test('a differing bank name stands below the account name, an equal one does not', async () => {
    const { unmount } = renderScreen(fakeBalances([{ groups: [singleGroup({ name: 'Girokonto' }, 'Giro')] }]));
    const table = await screen.findByRole('table');
    const differing = table.querySelector('tr.balances-single') as HTMLElement;
    expect(differing.querySelector('small.balances-bankname')?.textContent).toBe('Girokonto');
    unmount();

    renderScreen(fakeBalances([{ groups: [singleGroup({ name: 'giro' }, 'Giro')] }]));
    const equal = (await screen.findByRole('table')).querySelector('tr.balances-single') as HTMLElement;
    expect(equal.querySelector('small.balances-bankname')).toBeNull();
  });

  test('entering a balance in the single row saves it for the bank account', async () => {
    const user = userEvent.setup();
    const api = fakeBalances([{ groups: [singleGroup({ name: 'Giro' }, 'Giro')] }]);
    renderScreen(api);
    await user.click(await screen.findByRole('button', { name: 'Giro' }));
    const input = screen.getByRole('textbox', { name: 'Giro' });
    await user.clear(input);
    await user.type(input, '100+50{Enter}');
    await waitFor(() => expect(api.setBalance).toHaveBeenCalledWith('2026-06', 1, '100+50'));
  });

  test('a statement difference in the single row offers take and keep', async () => {
    const user = userEvent.setup();
    const base = fakeBalances([{
      groups: [singleGroup({ statementCents: 170000, source: 'statement' as const }, 'Giro')],
    }]);
    const api = Object.assign(base, {
      decideStatement: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    });
    renderScreen(api);
    expect(await screen.findByText('Laut Auszug 1.700,00 €')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Behalten' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(api.decideStatement).toHaveBeenCalledWith('2026-06', 1, true);
  });

  test('reconcile opens the correction for the account of the single row', async () => {
    const user = userEvent.setup();
    const api = Object.assign(fakeBalances([{ groups: [singleGroup({ name: 'Giro' }, 'Giro')] }]), {
      correct: vi.fn(async () => ({ canUndo: true, canRedo: false })),
      bankAccounts: vi.fn(async () => []),
    }) as BalancesApi;
    const ledger = Object.assign(fakeLedger(), {
      accounts: vi.fn(async () => [{ id: 1, name: 'Giro', archived: false }]),
      categories: vi.fn(async () => []),
    }) as unknown as LedgerApi;
    render(
      <BalancesScreen api={api} ledger={ledger} month="2026-06" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    await user.click(await screen.findByRole('button', { name: 'Abgleichen' }));
    expect(await screen.findByRole('dialog', { name: 'Abgleichen' })).toBeTruthy();
  });

  test('the same account shows one row in one month and a group in the next', async () => {
    const api = fakeBalances([{ groups: [singleGroup({ name: 'Giro' }, 'Giro')] }, {}]);
    const ledger = fakeLedger();
    const view = render(
      <BalancesScreen api={api} ledger={ledger} month="2026-06" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    const table = await screen.findByRole('table');
    expect(table.querySelectorAll('tr.balances-single').length).toBe(1);

    view.rerender(
      <BalancesScreen api={api} ledger={ledger} month="2026-07" registerActions={vi.fn()} onOpenLedger={() => {}} onOpenImport={() => {}} />,
    );
    await waitFor(() => expect(table.querySelector('tr.balances-single')).toBeNull());
    expect(table.querySelector('tr.balances-group')?.textContent).toContain('Giro');
    expect(within(table).getByText('Tagesgeld')).toBeTruthy();
  });
});

describe('Kontostände: Mit Assistent klären', () => {
  const zeroGroup = { ...report('2026-06').groups[0]!, diffCents: 0 };

  test('der Knopf steht bei einer Differenz und öffnet den Assistenten mit dem Konto', async () => {
    const assistant = assistantLink();
    renderScreen(fakeBalances(), '2026-06', {}, assistant);
    const table = await screen.findByRole('table');
    await user().click(within(table).getByRole('button', { name: ASK }));
    expect(assistant.askBalance).toHaveBeenCalledWith({ month: '2026-06', accountId: 1, from: null, accountName: 'Giro' }, false);
  });

  test('ohne Differenz fehlt er', async () => {
    renderScreen(fakeBalances([{ groups: [zeroGroup], total: { ...report('2026-06').total, diffCents: 0 } }]), '2026-06', {}, assistantLink());
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });

  test('bei unvollständiger Erfassung fehlt er', async () => {
    const incomplete = { groups: [{ ...report('2026-06').groups[0]!, recorded: 1, expected: 2, diffCents: null }], total: { recorded: 1, expected: 2, bankCents: 173456, bookedCents: 170000, diffCents: null } };
    renderScreen(fakeBalances([incomplete]), '2026-06', {}, assistantLink());
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });

  test('ohne Assistenten-Kontext fehlt er', async () => {
    renderScreen(fakeBalances());
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });

  test('ist der Assistent ausgeblendet, fehlt er ebenfalls', async () => {
    renderScreen(fakeBalances(), '2026-06', {}, assistantLink({ askBalance: undefined }));
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });

  test('die Summenzeile bietet ihn ohne Kontentrennung mit allen Konten an', async () => {
    const assistant = assistantLink();
    renderScreen(fakeBalances([{ groups: [zeroGroup], perAccount: false }]), '2026-06', {}, assistant);
    const table = await screen.findByRole('table');
    await user().click(within(table).getByRole('button', { name: ASK }));
    expect(assistant.askBalance).toHaveBeenCalledWith({ month: '2026-06', accountId: null, from: null, accountName: null }, false);
  });

  test('bei Kontentrennung steht in der Summenzeile kein Knopf', async () => {
    renderScreen(fakeBalances([{ groups: [zeroGroup], perAccount: true }]), '2026-06', {}, assistantLink());
    const table = await screen.findByRole('table');
    expect(within(table).queryByRole('button', { name: ASK })).toBeNull();
  });

  test('die Kachel der Gesamtdifferenz bietet den Knopf für den gesamten Kontostand', async () => {
    const assistant = assistantLink();
    renderScreen(fakeBalances(), '2026-06', {}, assistant);
    const stat = await summaryDiff();
    await user().click(within(stat).getByRole('button', { name: ASK }));
    expect(assistant.askBalance).toHaveBeenCalledWith({ month: '2026-06', accountId: null, from: null, accountName: null }, false);
  });

  test('die Kachel zeigt den Knopf nicht bei Differenz 0', async () => {
    renderScreen(fakeBalances([{ groups: [zeroGroup], total: { ...report('2026-06').total, diffCents: 0 } }]), '2026-06', {}, assistantLink());
    const stat = await summaryDiff();
    expect(within(stat).queryByRole('button', { name: ASK })).toBeNull();
  });

  test('die Kachel zeigt den Knopf nicht bei unvollständiger Erfassung', async () => {
    const incomplete = { groups: [{ ...report('2026-06').groups[0]!, recorded: 1, expected: 2, diffCents: null }], total: { recorded: 1, expected: 2, bankCents: 173456, bookedCents: 170000, diffCents: null } };
    renderScreen(fakeBalances([incomplete]), '2026-06', {}, assistantLink());
    const stat = await summaryDiff();
    expect(within(stat).queryByRole('button', { name: ASK })).toBeNull();
  });

  test('die Kachel zeigt den Knopf nicht ohne Assistenten', async () => {
    renderScreen(fakeBalances());
    const stat = await summaryDiff();
    expect(within(stat).queryByRole('button', { name: ASK })).toBeNull();
  });
});

/** Die Kachel „Differenz“ über der Tabelle. */
async function summaryDiff(): Promise<HTMLElement> {
  await screen.findByRole('table');
  return document.querySelector('.balances-stats .stat.diff') as HTMLElement;
}

function user() {
  return userEvent.setup();
}

test('undo and redo name the keys in the chosen language', async () => {
  setLocale('en');
  renderScreen(fakeBalances());
  expect((await screen.findByRole('button', { name: 'Undo' })).getAttribute('title')).toBe('Undo (Ctrl+Z)');
  expect(screen.getByRole('button', { name: 'Redo' }).getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');
});
