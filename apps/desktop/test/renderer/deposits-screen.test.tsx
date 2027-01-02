import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DepositReport } from '@mosaix/core';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { DepositsApi } from '../../src/renderer/src/api/deposits';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import { DepositsScreen } from '../../src/renderer/src/deposits/DepositsScreen';
import { setLocale } from '../../src/renderer/src/i18n';

// Das Diagramm ist ECharts; hier zählt nur, welche Optionen es bekommt.
const chartOptions: unknown[] = [];
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: ({ option, ariaLabel }: { option: unknown; ariaLabel: string }) => {
    chartOptions.push(option);
    return <div role="img" aria-label={ariaLabel} />;
  },
}));

beforeEach(() => {
  setLocale('de');
  chartOptions.length = 0;
});

/** Bericht für Dezember 2026: ein Tagesgeldkonto (500.000 €, 1.800 ‰) und zwei Verträge. */
function report(over: Partial<DepositReport> = {}): DepositReport {
  const stands = Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    savingsCents: 500000,
    depositCents: i < 11 ? 2542000 : 1000000,
  }));
  const interest = Array.from({ length: 24 }, (_, i) => ({
    month: `${i < 12 ? 2026 : 2027}-${String((i % 12) + 1).padStart(2, '0')}`,
    savingsCents: i === 0 ? 750 : 0,
    depositCents: 0,
    expectedCents: i === 17 ? 42000 : 0,
  }));
  return {
    month: '2026-12',
    today: '2026-12-23',
    availableCents: 500000,
    availableComplete: true,
    boundCents: 2542000,
    dueCents: 1542000,
    receivedCents: 23400,
    expectedCents: 60000,
    savings: [{ bankAccountId: 1, name: 'Tagesgeld', rateMilli: 1800, standCents: 500000, receivedCents: 23400 }],
    deposits: [
      {
        deposit: {
          id: 10,
          name: 'Südbank',
          terms: { principalCents: 1500000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' },
          closedOn: null,
          sortOrder: 0,
        },
        maturity: '2026-12-16',
        closeDate: null,
        due: true,
        stand: { cents: 1542000, expression: null, kind: 'computed' },
        suggestedCents: 1542000,
      },
      {
        deposit: {
          id: 11,
          name: 'Nordbank',
          terms: { principalCents: 1000000, rateMilli: 3000, start: '2026-06-01', months: 12, mode: 'end' },
          closedOn: null,
          sortOrder: 1,
        },
        maturity: '2027-06-01',
        closeDate: null,
        due: false,
        stand: { cents: 1000000, expression: null, kind: 'computed' },
        suggestedCents: null,
      },
    ],
    stands,
    interest,
    names: ['Südbank', 'Nordbank'],
    ...over,
  } as DepositReport;
}

function fakeDeposits(reports: (month: string) => Promise<DepositReport> | DepositReport = (m) => report({ month: m })) {
  return {
    report: vi.fn(async (month: string) => reports(month)),
    due: vi.fn(async () => ({ count: 1 })),
  } as unknown as DepositsApi & { report: ReturnType<typeof vi.fn> };
}

function fakeLedger(): LedgerApi {
  return {
    accounts: vi.fn(async () => []),
    history: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  } as unknown as LedgerApi;
}

function renderScreen(
  api: DepositsApi,
  month = '2026-12',
  extra: Partial<Parameters<typeof DepositsScreen>[0]> = {},
) {
  const registerActions = vi.fn();
  const ledger = fakeLedger();
  const onOpenImport = vi.fn();
  const onChanged = vi.fn();
  const view = render(
    <DepositsScreen
      bookId="book"
      api={api}
      ledger={ledger}
      balances={{} as BalancesApi}
      month={month}
      registerActions={registerActions}
      onOpenImport={onOpenImport}
      onChanged={onChanged}
      {...extra}
    />,
  );
  return { ...view, registerActions, ledger, onOpenImport, onChanged };
}

describe('Fest- & Tagesgeld: Kopf', () => {
  test('zeigt Summe, verfügbar, gebunden, fällig und die Zinsen', async () => {
    renderScreen(fakeDeposits());
    expect(await screen.findByText('Fest- und Tagesgeld, Dezember 2026')).toBeTruthy();
    expect(screen.getByText('30.420,00 €')).toBeTruthy();
    expect(screen.getByText('sofort verfügbar')).toBeTruthy();
    expect(screen.getByText('gebunden')).toBeTruthy();
    expect(screen.getByText('davon 15.420,00 € fällig')).toBeTruthy();
    expect(screen.getByText('Zinsen erhalten, 2026')).toBeTruthy();
    expect(screen.getByText('234,00 €')).toBeTruthy();
    expect(screen.getByText('Festgeldzinsen erwartet bis Ende 2027')).toBeTruthy();
    expect(screen.getByText('600,00 €')).toBeTruthy();
  });

  test('ohne availableComplete steht der Hinweis zum fehlenden Stand', async () => {
    renderScreen(fakeDeposits(() => report({ availableComplete: false })));
    expect(await screen.findByText('Stand fehlt bei mindestens einem Konto')).toBeTruthy();
  });

  test('Summe 0: kein Balken und keine NaN-Ausgabe', async () => {
    renderScreen(fakeDeposits(() => report({ availableCents: 0, boundCents: 0, dueCents: 0, deposits: [], savings: [{ bankAccountId: 1, name: 'Tagesgeld', rateMilli: 1800, standCents: 0, receivedCents: 0 }] })));
    await screen.findByText('Fest- und Tagesgeld, Dezember 2026');
    expect(document.querySelector('.dep-split')).toBeNull();
    expect(document.body.textContent).not.toContain('NaN');
  });

  test('nächste Fälligkeit ist die früheste offene, nicht fällige', async () => {
    renderScreen(fakeDeposits());
    expect(await screen.findByText('nächste Fälligkeit 01.06.2027')).toBeTruthy();
  });
});

describe('Fest- & Tagesgeld: Hinweise', () => {
  test('je fälligem Festgeld ein Hinweis mit passender Buchung', async () => {
    renderScreen(fakeDeposits());
    expect(await screen.findByText('Südbank ist seit 16.12.2026 fällig.')).toBeTruthy();
    expect(screen.getByText('Eine passende Buchung über 15.420,00 € liegt vor.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Prüfen' })).toHaveLength(1);
  });

  test('ohne passende Buchung steht der Hinweis „Noch keine passende Buchung vorhanden.“', async () => {
    renderScreen(fakeDeposits(() => report({
      deposits: [{ ...report().deposits[0]!, suggestedCents: null }],
    })));
    expect(await screen.findByText('Noch keine passende Buchung vorhanden.')).toBeTruthy();
  });

  test('„Prüfen“ setzt aria-expanded der Zeile auf true', async () => {
    const user = userEvent.setup();
    renderScreen(fakeDeposits());
    const check = await screen.findByRole('button', { name: 'Prüfen' });
    await user.click(check);
    const row = screen.getByRole('button', { name: /Südbank/ });
    expect(row.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('Fest- & Tagesgeld: Zeitleiste', () => {
  test('Reihenfolge Tagesgeld, Südbank, Nordbank; jede Zeile ist eine Schaltfläche', async () => {
    renderScreen(fakeDeposits());
    await screen.findByText('Konten und Verträge');
    const rows = document.querySelectorAll('button.dep-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Tagesgeld');
    expect(rows[1]!.textContent).toContain('Südbank');
    expect(rows[2]!.textContent).toContain('Nordbank');
  });

  test('ohne Vertragsdaten „Laufzeit fehlt“, ohne Stand „–“', async () => {
    renderScreen(fakeDeposits(() => report({
      savings: [{ bankAccountId: 1, name: 'Tagesgeld', rateMilli: 1800, standCents: null, receivedCents: null }],
      deposits: [{
        ...report().deposits[1]!,
        deposit: { ...report().deposits[1]!.deposit, terms: null },
        maturity: null,
      }],
    })));
    expect(await screen.findByText('Laufzeit fehlt')).toBeTruthy();
    expect(screen.getByText('–')).toBeTruthy();
  });
});

describe('Fest- & Tagesgeld: Diagramm', () => {
  test('Umschalten auf „Zinsen“ und „Als Tabelle“; die Tabelle hat Kopfzeilen mit scope="col"', async () => {
    const user = userEvent.setup();
    renderScreen(fakeDeposits());
    await screen.findByText('Konten und Verträge');
    await user.click(screen.getByRole('button', { name: 'Zinsen' }));
    const series = (chartOptions.at(-1) as { series: unknown[] }).series;
    expect(series).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Als Tabelle' }));
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) expect(header.getAttribute('scope')).toBe('col');
  });
});

describe('Fest- & Tagesgeld: leer', () => {
  test('ohne Konten und Verträge zwei Knöpfe; „Aus Excel importieren“ ruft onOpenImport auf', async () => {
    const user = userEvent.setup();
    const { onOpenImport } = renderScreen(fakeDeposits(() => report({ savings: [], deposits: [], names: [] })));
    expect(await screen.findByText('Noch kein Fest- oder Tagesgeld')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Aus Excel importieren' }));
    expect(onOpenImport).toHaveBeenCalledTimes(1);
    const empty = document.querySelector('.dep-empty') as HTMLElement;
    expect(within(empty).getAllByRole('button')).toHaveLength(2);
    expect(within(empty).getByRole('button', { name: 'Festgeld anlegen' })).toBeTruthy();
  });
});

describe('Fest- & Tagesgeld: Monatswechsel', () => {
  test('die Antwort für Mai kommt nach der für Juni; sichtbar bleibt Juni', async () => {
    const pending: Record<string, (r: DepositReport) => void> = {};
    const api = fakeDeposits((month) => new Promise<DepositReport>((resolve) => {
      pending[month] = resolve;
    }));
    const { rerender } = render(
      <DepositsScreen
        bookId="book"
        api={api}
        ledger={fakeLedger()}
        balances={{} as BalancesApi}
        month="2026-05"
        registerActions={vi.fn()}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    rerender(
      <DepositsScreen
        bookId="book"
        api={api}
        ledger={fakeLedger()}
        balances={{} as BalancesApi}
        month="2026-06"
        registerActions={vi.fn()}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    await waitFor(() => expect(pending['2026-06']).toBeDefined());
    await act(async () => {
      pending['2026-06']!(report({ month: '2026-06', availableCents: 111100 }));
    });
    expect(await screen.findByText('Fest- und Tagesgeld, Juni 2026')).toBeTruthy();
    await act(async () => {
      pending['2026-05']!(report({ month: '2026-05', availableCents: 999900 }));
    });
    expect(screen.getByText('Fest- und Tagesgeld, Juni 2026')).toBeTruthy();
    expect(screen.queryByText('Fest- und Tagesgeld, Mai 2026')).toBeNull();
  });
});

describe('Fest- & Tagesgeld: Rückgängig', () => {
  test('die gemeldete Aktion ruft ledger.undo auf, lädt neu und meldet onChanged', async () => {
    const api = fakeDeposits();
    const { registerActions, ledger, onChanged } = renderScreen(api);
    await screen.findByText('Konten und Verträge');
    const actions = registerActions.mock.calls.find((call) => call[0] !== null)?.[0] as { undo(): void };
    expect(actions).toBeDefined();
    const before = api.report.mock.calls.length;
    await act(async () => {
      actions.undo();
    });
    await waitFor(() => expect(ledger.undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.report.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });
});

describe('Fest- & Tagesgeld: Schritt während des Monatswechsels', () => {
  test('nach einem Schritt wird der aktuelle Monat geladen, nicht der aus dem Schritt-Aufruf', async () => {
    const api = fakeDeposits();
    let finishUndo: (state: { canUndo: boolean; canRedo: boolean }) => void = () => {};
    const ledger = {
      accounts: vi.fn(async () => []),
      history: vi.fn(async () => ({ canUndo: true, canRedo: false })),
      undo: vi.fn(() => new Promise<{ canUndo: boolean; canRedo: boolean }>((resolve) => {
        finishUndo = resolve;
      })),
      redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    } as unknown as LedgerApi;
    const registerActions = vi.fn();
    const screenFor = (month: string) => (
      <DepositsScreen
        bookId="book"
        api={api}
        ledger={ledger}
        balances={{} as BalancesApi}
        month={month}
        registerActions={registerActions}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />
    );
    const { rerender } = render(screenFor('2026-05'));
    await screen.findByText('Konten und Verträge');
    const actions = registerActions.mock.calls.findLast((call) => call[0] !== null)?.[0] as { undo(): void };
    act(() => {
      actions.undo();
    });
    rerender(screenFor('2026-06'));
    await waitFor(() => expect(api.report).toHaveBeenCalledWith('2026-06'));
    await act(async () => {
      finishUndo({ canUndo: false, canRedo: true });
    });
    await waitFor(() => expect(ledger.history).toHaveBeenCalledTimes(2));
    expect(api.report).toHaveBeenLastCalledWith('2026-06');
  });
});

describe('Fest- & Tagesgeld: Bewegung und Namen', () => {
  test('die Klasse dep-intro ist nach dem ersten Laden gesetzt, nach 900 ms weg und kommt bei einem Monatswechsel nicht wieder', async () => {
    const api = fakeDeposits();
    const { container, rerender } = renderScreen(api, '2026-12');
    await screen.findByText('Konten und Verträge');
    const stack = () => container.querySelector('.dep-stack');
    expect(stack()?.classList.contains('dep-intro')).toBe(true);
    await waitFor(() => expect(stack()?.classList.contains('dep-intro')).toBe(false), { timeout: 2000 });
    rerender(
      <DepositsScreen
        bookId="book"
        api={api}
        ledger={fakeLedger()}
        balances={{} as BalancesApi}
        month="2027-01"
        registerActions={vi.fn()}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    await waitFor(() => expect(api.report).toHaveBeenCalledWith('2027-01'));
    await screen.findByText('Konten und Verträge');
    expect(stack()?.classList.contains('dep-intro')).toBe(false);
  });

  test('lange Namen in der Zeitleiste tragen den vollen Namen als title', async () => {
    const api = fakeDeposits((month) => {
      const base = report({ month });
      return { ...base, deposits: base.deposits.map((row) => ({ ...row, deposit: { ...row.deposit, name: 'Festgeld mit sehr langem Namen zur Prüfung' } })) };
    });
    renderScreen(api);
    await screen.findByText('Konten und Verträge');
    const names = screen.getAllByText('Festgeld mit sehr langem Namen zur Prüfung');
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name.getAttribute('title')).toBe('Festgeld mit sehr langem Namen zur Prüfung');
  });
});

describe('Fest- & Tagesgeld: Fix-Runde', () => {
  test('ohne Tagesgeld, aber mit einem beendeten Festgeld früherer Monate, keine Leerseite', async () => {
    renderScreen(fakeDeposits(() => report({ savings: [], deposits: [], names: ['Altes Festgeld'] })));
    expect(await screen.findByText('Fest- und Tagesgeld, Dezember 2026')).toBeTruthy();
    expect(screen.queryByText('Noch kein Fest- oder Tagesgeld')).toBeNull();
  });

  test('ohne Rückgängig-Schritt tun Knopf und Tastatur nichts', async () => {
    const user = userEvent.setup();
    const ledger = {
      accounts: vi.fn(async () => []),
      history: vi.fn(async () => ({ canUndo: false, canRedo: false })),
      undo: vi.fn(async () => ({ canUndo: false, canRedo: false })),
      redo: vi.fn(async () => ({ canUndo: false, canRedo: false })),
    } as unknown as LedgerApi;
    const registerActions = vi.fn();
    render(
      <DepositsScreen
        bookId="book"
        api={fakeDeposits()}
        ledger={ledger}
        balances={{} as BalancesApi}
        month="2026-12"
        registerActions={registerActions}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    await screen.findByText('Fest- und Tagesgeld, Dezember 2026');
    await waitFor(() => expect(ledger.history).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
    const actions = registerActions.mock.calls.find((call) => call[0] !== null)?.[0] as { undo(): void; redo(): void };
    await act(async () => {
      actions.undo();
      actions.redo();
    });
    expect(ledger.undo).not.toHaveBeenCalled();
    expect(ledger.redo).not.toHaveBeenCalled();
  });
});

describe('Fest- & Tagesgeld: Meldung beim Monatswechsel', () => {
  test('eine Fehlermeldung aus dem alten Monat ist beim Monatswechsel weg', async () => {
    const ledger = {
      accounts: vi.fn(async () => []),
      history: vi.fn(async () => ({ canUndo: true, canRedo: false })),
      undo: vi.fn(async () => { throw new Error('boom'); }),
      redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    } as unknown as LedgerApi;
    const registerActions = vi.fn();
    const props = {
      bookId: 'book',
      api: fakeDeposits(),
      ledger,
      balances: {} as BalancesApi,
      registerActions,
      onOpenImport: vi.fn(),
      onChanged: vi.fn(),
    };
    const view = render(<DepositsScreen {...props} month="2026-12" />);
    await screen.findByText('Fest- und Tagesgeld, Dezember 2026');
    const actions = registerActions.mock.calls.find((call) => call[0] !== null)?.[0] as { undo(): void };
    await act(async () => {
      actions.undo();
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
    view.rerender(<DepositsScreen {...props} month="2027-01" />);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

test('undo and redo name the keys in the chosen language', async () => {
  setLocale('en');
  renderScreen(fakeDeposits());
  expect((await screen.findByRole('button', { name: 'Undo' })).getAttribute('title')).toBe('Undo (Ctrl+Z)');
  expect(screen.getByRole('button', { name: 'Redo' }).getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');
});
