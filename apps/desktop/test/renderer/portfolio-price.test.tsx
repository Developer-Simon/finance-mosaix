import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PerformanceParts, PortfolioPosition, PortfolioReport } from '@mosaix/core';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { PortfolioScreen, type PortfolioScreenProps } from '../../src/renderer/src/portfolio/PortfolioScreen';
import { PositionTable, type PositionTableProps } from '../../src/renderer/src/portfolio/PositionTable';
import { PriceField, changedPrice } from '../../src/renderer/src/portfolio/PriceField';
import { usePriceQueue } from '../../src/renderer/src/portfolio/usePriceQueue';
import { setLocale } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

function field(over: Partial<{ initial: string; onCommit: () => void; onCancel: () => void }> = {}) {
  const onCommit = over.onCommit ?? vi.fn();
  const onCancel = over.onCancel ?? vi.fn();
  render(
    <PriceField initial={over.initial ?? '1,5'} placeholder="0,00" label="Kurs" onCommit={onCommit} onCancel={onCancel} />,
  );
  return { input: screen.getByRole('textbox', { name: 'Kurs' }), onCommit, onCancel };
}

describe('Kursfeld: Tastatur', () => {
  test('Enter speichert und geht eine Zeile weiter', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field();
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('1,5', 1);
  });

  test('Tab geht eine Zeile weiter', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '2' });
    await user.click(input);
    await user.keyboard('{Tab}');
    expect(onCommit).toHaveBeenCalledWith('2', 1);
  });

  test('Umschalt+Tab geht eine Zeile zurück', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '3' });
    await user.click(input);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(onCommit).toHaveBeenCalledWith('3', -1);
  });

  test('Escape verwirft ohne Speichern', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, '99');
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('ein Ausdruck wie =214,76/95 wird unverändert übergeben', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '' });
    await user.click(input);
    await user.type(input, '=214,76/95');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('=214,76/95', 1);
    expect(screen.queryByText('Bitte einen Kurs über 0 eingeben')).toBeNull();
  });

  test('leer übergeben, damit ein vorhandener Kurs gelöscht werden kann', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field();
    await user.click(input);
    await user.clear(input);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('', 1);
    expect(changedPrice('1,5', '')).toBe('');
    expect(changedPrice('', '')).toBeNull();
  });

  test('unverändert wird nicht gespeichert', () => {
    expect(changedPrice('1,5', '1,5')).toBeNull();
    expect(changedPrice('1,5', ' 1,5 ')).toBeNull();
    expect(changedPrice('1,5', '2')).toBe('2');
  });

  test('ungültig bleibt mit Fokus, markiert und mit Meldung', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, '0');
    await user.keyboard('{Enter}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte einen Kurs über 0 eingeben')).not.toBeNull();
  });

  test('Klick woandershin verwirft Ungültiges', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'abc');
    await user.click(document.body);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('Klick woandershin speichert Gültiges', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field({ initial: '4' });
    await user.click(input);
    await user.clear(input);
    await user.type(input, '5');
    await user.click(document.body);
    expect(onCommit).toHaveBeenCalledWith('5', 0);
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('Warteschlange für Kurse', () => {
  test('fast entry keeps every price while the server is slow', async () => {
    const calls: Array<[number, string, string]> = [];
    const resolvers: Array<() => void> = [];
    const save = vi.fn(
      (id: number, month: string, input: string) =>
        new Promise<void>((resolve) => {
          calls.push([id, month, input]);
          resolvers.push(resolve);
        }),
    );
    const { result } = renderHook(() => usePriceQueue(save, '2026-03'));

    await act(async () => {
      result.current.enqueue(1, '2026-03', '10');
      result.current.enqueue(2, '2026-03', '20');
      result.current.enqueue(3, '2026-03', '30');
    });

    expect(calls).toEqual([[1, '2026-03', '10']]);
    expect([...result.current.pending.entries()]).toEqual([
      [1, '10'],
      [2, '20'],
      [3, '30'],
    ]);

    await act(async () => {
      resolvers[0]!();
    });
    expect(calls.map((c) => c[0])).toEqual([1, 2]);

    await act(async () => {
      resolvers[1]!();
    });
    await act(async () => {
      resolvers[2]!();
    });
    expect(calls.map((c) => c[0])).toEqual([1, 2, 3]);
    expect(result.current.pending.size).toBe(0);
  });

  test('a refused price shows its error on its own row', async () => {
    const save = vi.fn(async (id: number) => {
      if (id === 2) throw new Error('Price rejected');
    });
    const { result } = renderHook(() => usePriceQueue(save, '2026-03'));

    act(() => {
      result.current.enqueue(1, '2026-03', '10');
      result.current.enqueue(2, '2026-03', '0');
      result.current.enqueue(3, '2026-03', '30');
    });
    await act(async () => {});

    expect(result.current.errors.get(2)).toBe('Etwas ist schiefgelaufen: Price rejected');
    expect(result.current.errors.has(1)).toBe(false);
    expect(result.current.errors.has(3)).toBe(false);
    expect(result.current.pending.has(2)).toBe(false);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(3, '2026-03', '30');
  });
});

describe('Warteschlange beim Monatswechsel', () => {
  test('ein Monatswechsel leert Anzeige und Fehler, wartende Kurse werden trotzdem gespeichert', async () => {
    const calls: Array<[number, string]> = [];
    const resolvers: Array<() => void> = [];
    const save = vi.fn(
      (id: number, month: string) =>
        new Promise<void>((resolve, reject) => {
          calls.push([id, month]);
          resolvers.push(id === 2 ? () => reject(new Error('nope')) : resolve);
        }),
    );
    const { result, rerender } = renderHook(({ month }) => usePriceQueue(save, month), {
      initialProps: { month: '2026-03' },
    });

    await act(async () => {
      result.current.enqueue(1, '2026-03', '10');
      result.current.enqueue(2, '2026-03', '20');
    });
    expect(result.current.pending.size).toBe(2);

    rerender({ month: '2026-04' });
    expect(result.current.pending.size).toBe(0);
    expect(result.current.errors.size).toBe(0);

    await act(async () => {
      resolvers[0]!();
    });
    await act(async () => {
      resolvers[1]!();
    });
    expect(calls).toEqual([[1, '2026-03'], [2, '2026-03']]);
    expect(result.current.errors.size).toBe(0);
  });
});

describe('Fehler eines älteren Versuchs', () => {
  test('a rejected older attempt does not set the error of a newer entry for the same row', async () => {
    const rejects: Array<() => void> = [];
    const resolves: Array<() => void> = [];
    const save = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          rejects.push(() => reject(new Error('old')));
          resolves.push(resolve);
        }),
    );
    const { result } = renderHook(() => usePriceQueue(save, '2026-03'));

    await act(async () => {
      result.current.enqueue(1, '2026-03', '10');
    });
    await act(async () => {
      result.current.enqueue(1, '2026-03', '20');
    });
    expect(result.current.pending.get(1)).toBe('20');

    await act(async () => {
      rejects[0]!();
    });
    expect(result.current.errors.has(1)).toBe(false);
    expect(result.current.pending.get(1)).toBe('20');

    await act(async () => {
      resolves[1]!();
    });
    expect(result.current.errors.has(1)).toBe(false);
    expect(result.current.pending.size).toBe(0);
  });
});

describe('Kurse in englischer Oberfläche', () => {
  test('ein Kurs mit Komma wird unverändert übernommen', async () => {
    setLocale('en');
    try {
      const user = userEvent.setup();
      const { input, onCommit } = field({ initial: '1234,5' });
      await user.click(input);
      await user.keyboard('{Enter}');
      expect(onCommit).toHaveBeenCalledWith('1234,5', 1);
      expect(changedPrice('1234,5', '1234,5')).toBeNull();
    } finally {
      setLocale('de');
    }
  });
});

const zero: PerformanceParts = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };

/** Position mit Bestand und Kurs im Monat; Kurse in Millionstel Euro. */
function position(id: number, micro: number | null): PortfolioPosition {
  return {
    security: { id, name: `Fonds ${id}`, isin: null, symbol: null, excelCode: null, sortOrder: id },
    quantity: 100_000_000,
    price: micro === null ? null : { micro, month: '2026-03', kind: 'actual' },
    valueCents: 0,
    investCents: 0,
    performance: { ...zero },
    dividends12Cents: 0,
    estimated: false,
    depots: [],
    history: [],
    lastSale: null,
    priceExpression: null,
  };
}

function reportFor(month: string, positions: PortfolioPosition[]): PortfolioReport & { month: string } {
  return { month, months: [], positions, missingPrices: 0, withoutInvest: [] };
}

function tableProps(over: Partial<PositionTableProps> = {}): PositionTableProps {
  return {
    report: reportFor('2026-03', [position(1, 1_234_500_000), position(2, 2_000_000)]),
    view: 'value',
    filters: { sales: false, dividends: false },
    selected: null,
    pending: new Map(),
    errors: new Map(),
    onSelect: vi.fn(),
    onPrice: vi.fn(),
    onInvest: vi.fn(),
    ...over,
  };
}

describe('Kurse in der Tabelle', () => {
  test('editing in English round-trips the price', async () => {
    setLocale('en');
    try {
      const user = userEvent.setup();
      const props = tableProps();
      render(<PositionTable {...props} />);
      await user.click(screen.getByRole('button', { name: 'Change price of Fonds 1' }));
      expect((screen.getByRole('textbox', { name: 'Price of Fonds 1' }) as HTMLInputElement).value).toBe('1234,5');
      await user.keyboard('{Enter}');
      expect(props.onPrice).not.toHaveBeenCalled();
    } finally {
      setLocale('de');
    }
  });

  test('changing the month saves into the old month', async () => {
    const user = userEvent.setup();
    const props = tableProps();
    const { rerender } = render(<PositionTable {...props} />);
    await user.click(screen.getByRole('button', { name: 'Kurs Fonds 1 ändern' }));
    await user.clear(screen.getByRole('textbox', { name: 'Kurs Fonds 1' }));
    await user.type(screen.getByRole('textbox', { name: 'Kurs Fonds 1' }), '99');
    rerender(<PositionTable {...props} report={reportFor('2026-04', [position(1, 1_234_500_000), position(2, 2_000_000)])} />);
    expect(props.onPrice).toHaveBeenCalledTimes(1);
    expect(props.onPrice).toHaveBeenCalledWith(1, '99', '2026-03');
    expect(screen.queryByRole('textbox', { name: 'Kurs Fonds 1' })).toBeNull();
  });
});

describe('Schnelle Eingabe auf der Seite', () => {
  test('fast entry keeps every price while the server is slow', async () => {
    const user = userEvent.setup();
    const resolvers: Array<() => void> = [];
    const setPrice = vi.fn(() => new Promise<unknown>((resolve) => resolvers.push(() => resolve({ canUndo: true, canRedo: false }))));
    const portfolio = {
      report: vi.fn(async () => ({
        ...reportFor('2026-03', [position(1, 1_000_000), position(2, 2_000_000), position(3, 3_000_000)]),
        months: [{ month: '2026-03', valueCents: 0, investCents: 0, flowCents: 0, priceChangeCents: null, dividendCents: 0, performance: { ...zero }, unpriced: 0, withoutInvest: 0, incomplete: 0 }],
        today: '2026-12-28',
      })),
      setPrice,
    };
    const ledger = {
      history: vi.fn(async () => ({ canUndo: false, canRedo: false })),
      undo: vi.fn(),
      redo: vi.fn(),
    };
    const props: PortfolioScreenProps = {
      api: portfolio as unknown as PortfolioApi,
      ledger: ledger as unknown as LedgerApi,
      balances: { bankAccounts: vi.fn(async () => []) } as unknown as PortfolioScreenProps['balances'],
      month: '2026-03',
      setMonth: vi.fn(),
      registerActions: vi.fn(),
      onOpenImport: vi.fn(),
      onChanged: vi.fn(),
    };
    render(<PortfolioScreen {...props} />);
    const field = (name: string) => screen.getByRole('textbox', { name: `Kurs ${name}` }) as HTMLInputElement;

    await user.click(await screen.findByRole('button', { name: 'Kurs Fonds 1 ändern' }));
    await user.clear(field('Fonds 1'));
    await user.type(field('Fonds 1'), '3');
    await user.keyboard('{Tab}');
    await user.clear(field('Fonds 2'));
    await user.type(field('Fonds 2'), '4');
    await user.keyboard('{Tab}');
    await user.clear(field('Fonds 3'));
    await user.type(field('Fonds 3'), '5');

    // Nur der erste Kurs ist unterwegs; die anderen warten in Eingabereihenfolge.
    await waitFor(() => expect(setPrice).toHaveBeenCalledTimes(1));
    await act(async () => resolvers[0]!());
    // Der neue Bericht kommt, das offene Feld behält Text und Fokus.
    await waitFor(() => expect(setPrice).toHaveBeenCalledTimes(2));
    expect(field('Fonds 3').value).toBe('5');
    expect(document.activeElement).toBe(field('Fonds 3'));

    await user.keyboard('{Tab}');
    await waitFor(() => expect(setPrice).toHaveBeenCalledTimes(2));
    await act(async () => resolvers[1]!());
    await waitFor(() => expect(setPrice).toHaveBeenCalledTimes(3));
    await act(async () => resolvers[2]!());

    expect(setPrice.mock.calls).toEqual([[1, '2026-03', '3'], [2, '2026-03', '4'], [3, '2026-03', '5']]);
  });
});
