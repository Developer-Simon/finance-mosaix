import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WealthChange, WealthItem, WealthPoint, WealthReport } from '@mosaix/core';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import { WealthScreen } from '../../src/renderer/src/reports/WealthScreen';
import { setLocale } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

beforeEach(() => {
  setLocale('de');
  // Heute ist der 27. Dezember 2026; nur das Datum wird angehalten, Timer laufen weiter.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 27, 12));
  // Die Fläche ist 674 px breit und beginnt bei 0.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, width: 674, top: 0, right: 674, bottom: 250, height: 250, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function point(month: string, cash: number, overrides: Partial<WealthPoint> = {}): WealthPoint {
  return {
    month,
    cashCents: cash,
    savingsCents: 0,
    depositCents: 0,
    cashCarried: false,
    savingsCarried: false,
    portfolioCents: 0,
    portfolio: { positions: 0, carriedPrices: 0, unpriced: 0 },
    deltaCents: 100000,
    averageExpenseCents: 500000,
    items: [],
    ...overrides,
  };
}

// Summe je Monat: 10.000 €, 20.000 €, 30.000 €. Reichweite am Ende: 6 Monate.
const points: WealthPoint[] = [
  point('2026-10', 1000000),
  point('2026-11', 2000000),
  point('2026-12', 3000000),
];

const change: WealthChange = {
  from: '2026-06',
  to: '2026-12',
  savedCents: 500000,
  interestCents: 0,
  investedCents: -100000,
  transferCents: 0,
  priceCents: 0,
  newCents: 0,
  newNames: [],
  unexplainedCents: 20000,
  totalCents: 420000,
};

function renderWealth({ month = '2026-12', report }: { month?: string; report: WealthReport | Promise<WealthReport> }) {
  const api = { wealth: vi.fn(() => Promise.resolve(report)) };
  const handlers = {
    setMonth: vi.fn(),
    onKind: vi.fn(),
    onOpenBalances: vi.fn(),
    onOpenDeposits: vi.fn(),
    onOpenPortfolio: vi.fn(),
  };
  const ui = (m: string) => (
    <WealthScreen
      api={api as unknown as ReportsApi}
      month={m}
      setMonth={handlers.setMonth}
      kind="bars"
      onKind={handlers.onKind}
      onOpenBalances={handlers.onOpenBalances}
      onOpenDeposits={handlers.onOpenDeposits}
      onOpenPortfolio={handlers.onOpenPortfolio}
    />
  );
  const view = render(ui(month));
  return { ...view, api, ...handlers, rerenderMonth: (m: string) => view.rerender(ui(m)) };
}

const stage = () => screen.getByTestId('wealth-stage');
const headline = () => document.querySelector('.wealth-sum')!.textContent;

test('the page asks for twelve months ending with the header month', async () => {
  const { api } = renderWealth({ month: '2026-06', report: { points: [], change: null, recorded: true, hasDeposits: false, hasPortfolio: false } });
  // Vor dem ersten Stand steht jeder Monat mit 0 da.
  await screen.findByText('0,00 €', { selector: '.wealth-sum' });
  expect(api.wealth).toHaveBeenLastCalledWith({ from: '2025-07', to: '2026-06' });
});

test('a header month in the future asks up to the current month and shows the last point', async () => {
  const { api } = renderWealth({ month: '2030-01', report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  expect(await screen.findByText('Vermögen · Dezember 2026')).toBeTruthy();
  expect(api.wealth).toHaveBeenLastCalledWith({ from: '2026-01', to: '2026-12' });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
});

test('pointing at a month changes the headline, leaving restores it', async () => {
  const { rerenderMonth } = renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change } });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  fireEvent.pointerMove(stage(), { clientX: 520 });
  expect(headline()).toBe('10.000,00 €');
  expect(screen.getByText('6 Monate')).toBeTruthy();
  expect(screen.getByText('Veränderung')).toBeTruthy();
  fireEvent.pointerLeave(stage());
  expect(headline()).toBe('30.000,00 €');
});

test('picking a month inside the window keeps the period', async () => {
  const { api, setMonth, rerenderMonth } = renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  fireEvent.click(stage(), { clientX: 520 });
  expect(setMonth).toHaveBeenLastCalledWith('2026-10');
  rerenderMonth('2026-10');
  await screen.findByText('10.000,00 €', { selector: '.wealth-sum' });
  expect(api.wealth).toHaveBeenCalledTimes(1);
});

test('a header month outside the window moves the period', async () => {
  const { api, rerenderMonth } = renderWealth({ month: '2026-06', report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  // Vor dem ersten Stand steht der Monat mit 0 da.
  await screen.findByText('0,00 €', { selector: '.wealth-sum' });
  rerenderMonth('2025-01');
  expect(api.wealth).toHaveBeenLastCalledWith({ from: '2024-02', to: '2025-01' });
});

test('while a new period loads, the old figures stay', async () => {
  const { api } = renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  let resolve!: (r: WealthReport) => void;
  api.wealth.mockImplementationOnce(() => new Promise<WealthReport>((r) => { resolve = r; }));
  fireEvent.click(screen.getByRole('button', { name: '24 Monate' }));
  expect(headline()).toBe('30.000,00 €');
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => resolve({ recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null }));
});

test('the delta gives its reason when a balance is carried', async () => {
  const carried = point('2026-12', 3000000, { cashCarried: true, deltaCents: null });
  renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points: [point('2026-11', 2000000), carried], change: null } });
  expect(await screen.findByText('Kontostände fehlen, letzter Stand gilt weiter')).toBeTruthy();
});

test('the delta gives its reason when the previous month is incomplete', async () => {
  renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points: [point('2026-12', 3000000, { deltaCents: null })], change: null } });
  expect(await screen.findByText('Vormonat unvollständig')).toBeTruthy();
});

test('an unknown reach shows a dash', async () => {
  const { container } = renderWealth({
    report: { recorded: true, hasDeposits: false, hasPortfolio: false, points: [point('2026-12', 3000000, { averageExpenseCents: null })], change: null },
  });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  expect(container.querySelector('.wealth-reach b')!.textContent).toBe('–');
});

test('change rows add up and unexplained leads to the balances', async () => {
  const { container, onOpenBalances } = renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change } });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  const card = container.querySelector('.wealth-change') as HTMLElement;
  expect(card.querySelectorAll('.wealth-ln')).toHaveLength(4);
  expect(within(card).getByText('+4.200,00 €', { selector: '.sum .num' })).toBeTruthy();
  fireEvent.click(within(card).getByRole('button', { name: 'Kontostände prüfen' }));
  expect(onOpenBalances).toHaveBeenCalledTimes(1);
});

test('the page shows no chart tooltip, pointing at a month leaves the figures to the header', async () => {
  renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  await screen.findByText('30.000,00 €', { selector: '.wealth-sum' });
  fireEvent.pointerMove(stage(), { clientX: 520 });
  expect(headline()).toBe('10.000,00 €');
  expect(document.querySelector('[data-testid="wealth-tip"]')).toBeNull();
});

test('newly recorded names its accounts', async () => {
  renderWealth({
    report: {
      recorded: true, hasDeposits: false, hasPortfolio: false,
      points,
      change: { ...change, newCents: 150000, newNames: ['A', 'B'], totalCents: 570000 },
    },
  });
  expect(await screen.findByText('A, B')).toBeTruthy();
});

test('without two complete months a note replaces the change', async () => {
  renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points, change: null } });
  expect(await screen.findByText('Für den Vergleich fehlen zwei Monate mit vollständigen Kontoständen.')).toBeTruthy();
});

test('the composition explains carried balances', async () => {
  const items: WealthItem[] = [
    { layer: 'cash', id: 1, name: 'Girokonto', cents: 100000, carried: 'booked', dueSince: null },
    { layer: 'cash', id: 2, name: 'Verrechnungskonto', cents: 200000, carried: '2026-10', dueSince: null },
  ];
  renderWealth({ report: { recorded: true, hasDeposits: false, hasPortfolio: false, points: [point('2026-12', 300000, { items })], change: null } });
  expect(await screen.findByText('laut Buchungen')).toBeTruthy();
  expect(screen.getByText('Stand von Oktober 2026')).toBeTruthy();
});

test('a due deposit shows the hint and leads to the deposits', async () => {
  const items: WealthItem[] = [
    { layer: 'deposit', id: 3, name: 'Festgeld Südbank', cents: 1500000, carried: null, dueSince: '2026-12-15' },
  ];
  const { container, onOpenDeposits } = renderWealth({
    report: { recorded: true, hasDeposits: false, hasPortfolio: false, points: [point('2026-12', 1500000, { items })], change: null },
  });
  expect(await screen.findByText('Festgeld Südbank ist seit 15.12.2026 fällig.')).toBeTruthy();
  fireEvent.click(within(container).getByRole('button', { name: 'Prüfen' }));
  expect(onOpenDeposits).toHaveBeenCalledTimes(1);
});

test('an empty book leads to the balances', async () => {
  const { onOpenBalances } = renderWealth({ report: { points: [], change: null, recorded: false, hasDeposits: false, hasPortfolio: false } });
  expect(await screen.findByText('Das Vermögen ergibt sich aus Kontoständen, Festgeld und Depot. Ein Kontostand je Monat genügt für den Anfang.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Kontostände öffnen' }));
  expect(onOpenBalances).toHaveBeenCalledTimes(1);
});

test('an error is announced', async () => {
  renderWealth({ report: Promise.reject(new Error('boom')) });
  expect(await screen.findByRole('alert')).toBeTruthy();
});

test('a book with only a portfolio shows its value', async () => {
  renderWealth({
    report: {
      recorded: true, hasDeposits: false, hasPortfolio: true, change: null,
      points: [point('2026-12', 0, { portfolioCents: 4821040, portfolio: { positions: 2, carriedPrices: 0, unpriced: 0 } })],
    },
  });
  await screen.findByText('48.210,40 €', { selector: '.wealth-sum' });
  expect(screen.queryByText('Noch keine Stände erfasst')).toBeNull();
});

test('the composition sums the portfolio up in one row and opens it', async () => {
  const { container, onOpenPortfolio } = renderWealth({
    report: {
      recorded: true, hasDeposits: false, hasPortfolio: true, change: null,
      points: [point('2026-12', 300000, { portfolioCents: 500000, portfolio: { positions: 19, carriedPrices: 3, unpriced: 1 } })],
    },
  });
  await screen.findByText('19 Positionen');
  const comp = container.querySelector('.wealth-comp') as HTMLElement;
  expect(within(comp).getByText('3 Kurse fortgeschrieben')).toBeTruthy();
  expect(within(comp).getByText('1 Position ohne Kurs')).toBeTruthy();
  // Positionen und Kursvermerk stehen in einer Zeile.
  expect(within(comp).getByText('19 Positionen').closest('small')!.textContent).toBe('19 Positionen · 3 Kurse fortgeschrieben · 1 Position ohne Kurs');
  fireEvent.click(within(comp).getByRole('button', { name: /Depot/ }));
  expect(onOpenPortfolio).toHaveBeenCalledTimes(1);
});

test('every row of the composition leads to its page', async () => {
  const items: WealthPoint['items'] = [
    { layer: 'cash', id: 1, name: 'Girokonto', cents: 100000, carried: null, dueSince: null },
    { layer: 'savings', id: 2, name: 'Tagesgeldkonto', cents: 200000, carried: null, dueSince: null },
    { layer: 'deposit', id: 3, name: 'Sparbrief', cents: 300000, carried: null, dueSince: null },
  ];
  const { container, onOpenBalances, onOpenDeposits, onOpenPortfolio } = renderWealth({
    report: { recorded: true, hasDeposits: true, hasPortfolio: false, change: null, points: [point('2026-12', 600000, { items })] },
  });
  await screen.findByText('Sparbrief');
  const comp = container.querySelector('.wealth-comp') as HTMLElement;
  fireEvent.click(within(comp).getByRole('button', { name: /Girokonto/ }));
  fireEvent.click(within(comp).getByRole('button', { name: /Tagesgeldkonto/ }));
  expect(onOpenBalances).toHaveBeenCalledTimes(2);
  fireEvent.click(within(comp).getByRole('button', { name: /Sparbrief/ }));
  expect(onOpenDeposits).toHaveBeenCalledTimes(1);
  expect(onOpenPortfolio).not.toHaveBeenCalled();
});

test('a carried price is named below the portfolio amount in the headline', async () => {
  const portfolio = { positions: 4, carriedPrices: 3, unpriced: 1 };
  const { container } = renderWealth({
    report: {
      recorded: true, hasDeposits: false, hasPortfolio: true, change: null,
      points: [
        point('2026-10', 1000000),
        point('2026-11', 1000000),
        point('2026-12', 300000, { portfolioCents: 500000, portfolio }),
      ],
    },
  });
  await screen.findByText('8.000,00 €', { selector: '.wealth-sum' });
  const top = container.querySelector('.wealth-top') as HTMLElement;
  // Der Vermerk steht in der Zeile der Änderung, damit das Diagramm beim Überfahren nicht springt.
  expect(within(top).getByText('3 Kurse fortgeschrieben').closest('.wealth-status')).toBeTruthy();
  expect(within(top).getByText('1 Position ohne Kurs')).toBeTruthy();
  // Beim Überfahren gilt der Monat unter dem Zeiger, ohne Kursvermerk.
  fireEvent.pointerMove(stage(), { clientX: 520 });
  expect(headline()).toBe('10.000,00 €');
  expect(within(top).queryByText('3 Kurse fortgeschrieben')).toBeNull();
  fireEvent.pointerLeave(stage());
});
