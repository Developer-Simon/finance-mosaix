import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PerformanceParts, PortfolioMonth, PortfolioReport } from '@mosaix/core';
import { ChartCard, type ChartCardProps } from '../../src/renderer/src/portfolio/ChartCard';
import { PortfolioChart } from '../../src/renderer/src/portfolio/PortfolioChart';
import { setLocale } from '../../src/renderer/src/i18n';
import { formatEuro, formatEuroSigned } from '../../src/renderer/src/reports/format';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

beforeEach(() => {
  setLocale('de');
  // Die Fläche ist 674 px breit und beginnt bei 0.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, width: 674, top: 0, right: 674, bottom: 250, height: 250, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => vi.restoreAllMocks());

const parts = (over: Partial<PerformanceParts> = {}): PerformanceParts => ({
  gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0, ...over,
});

const month = (m: string, over: Partial<PortfolioMonth> = {}): PortfolioMonth => ({
  month: m, valueCents: 0, investCents: 0, flowCents: 0, priceChangeCents: null,
  dividendCents: 0, performance: parts(), unpriced: 0, withoutInvest: 0, incomplete: 0, ...over,
});

// Januar bis März 2026; die Performance-Teile sind kumulativ, der Monatswert der Dividenden nicht.
const months: PortfolioMonth[] = [
  month('2026-01', {
    valueCents: 1000_00, investCents: 900_00, dividendCents: 5_00,
    performance: parts({ gainCents: 50_00, dividendCents: 5_00, investCents: 900_00 }),
  }),
  month('2026-02', {
    valueCents: 1100_00, investCents: 900_00, priceChangeCents: 60_00, flowCents: 40_00, dividendCents: 7_00,
    performance: parts({ gainCents: 110_00, realisedCents: 20_00, dividendCents: 12_00, investCents: 900_00 }),
  }),
  month('2026-03', {
    valueCents: 1200_00, investCents: 950_00, priceChangeCents: -10_00, dividendCents: 3_00, withoutInvest: 1, unpriced: 1, incomplete: 1,
    performance: parts({ gainCents: 120_00, realisedCents: 25_00, dividendCents: 15_00, investCents: 950_00, soldInvestCents: 200_00 }),
  }),
];

function report(over: Partial<PortfolioReport> = {}): PortfolioReport {
  return { months, positions: [], missingPrices: 0, withoutInvest: [], ...over };
}

function setup(over: Partial<ChartCardProps> = {}) {
  const props: ChartCardProps = {
    report: report(),
    month: '2026-03',
    view: 'value',
    onView: vi.fn(),
    filters: { sales: false, dividends: false },
    onFilters: vi.fn(),
    onPick: vi.fn(),
    ...over,
  };
  const view = render(<ChartCard {...props} />);
  return { ...view, props };
}

const stage = () => screen.getByRole('slider');
const headValue = () => screen.getByTestId('portfolio-head-value').textContent;

test('moving the pointer changes only the headline, leaving restores the selected month', () => {
  setup();
  expect(headValue()).toBe(formatEuro(1200_00));
  fireEvent.pointerMove(stage(), { clientX: 70 });
  expect(headValue()).toBe(formatEuro(1000_00));
  fireEvent.pointerLeave(stage());
  expect(headValue()).toBe(formatEuro(1200_00));
});

test('arrow left picks the previous month and click picks under the pointer', () => {
  const { props } = setup();
  fireEvent.keyDown(stage(), { key: 'ArrowLeft' });
  expect(props.onPick).toHaveBeenLastCalledWith('2026-02');
  fireEvent.click(stage(), { clientX: 70 });
  expect(props.onPick).toHaveBeenLastCalledWith('2026-01');
});

test('the table shows the same number as the headline in every view', () => {
  const { rerender, props } = setup({ report: report(), month: '2026-03', view: 'value' });
  fireEvent.click(screen.getByRole('button', { name: 'Als Tabelle' }));
  const row = () => screen.getByRole('row', { name: /März 2026/ });

  // Wert: Depotwert im Kopf und in der Tabelle.
  expect(within(row()).getByText(formatEuro(1200_00))).toBeTruthy();
  expect(headValue()).toBe(formatEuro(1200_00));

  // Performance mit beiden Filtern: Kopf und Zelle nennen dieselbe Summe.
  const total = 120_00 + 25_00 + 15_00;
  rerender(<ChartCard {...props} view="performance" filters={{ sales: true, dividends: true }} />);
  expect(headValue()).toBe(formatEuroSigned(total));
  expect(within(row()).getByText(formatEuroSigned(total))).toBeTruthy();
});

test('the dividend headline names the month amount the table shows', () => {
  setup({ view: 'dividends' });
  fireEvent.click(screen.getByRole('button', { name: 'Als Tabelle' }));
  expect(within(screen.getByRole('row', { name: /März 2026/ })).getByText(formatEuro(3_00))).toBeTruthy();
  expect(screen.getByTestId('portfolio-head-month').textContent).toContain(formatEuro(3_00));
});

test('a position that is both without invest and unpriced is named once', () => {
  setup({ view: 'performance' });
  expect(screen.getByText(/Eine Position ohne Invest oder Kurs zählt nicht zur Performance\./)).toBeTruthy();
  expect(screen.queryByText(/2 Positionen|Positionen ohne/)).toBeNull();
});

test('changing the view replaces the fading layer and keeps the headline', () => {
  const { container, rerender, props } = setup({ view: 'value' });
  const before = container.querySelector('.pf-swap');
  expect(before).toBeTruthy();
  const head = headValue();
  rerender(<ChartCard {...props} view="performance" />);
  expect(container.querySelector('.pf-swap')).not.toBe(before);
  // Ohne Filter zählt nur der Kursgewinn.
  expect(headValue()).toBe(formatEuroSigned(120_00));
  expect(head).toBe(formatEuro(1200_00));
});

test('a month outside the last twelve switches the range to all', () => {
  const long: PortfolioMonth[] = Array.from({ length: 24 }, (_, i) => {
    const year = 2025 + Math.floor(i / 12);
    const index = (i % 12) + 1;
    return month(`${year}-${String(index).padStart(2, '0')}`, { valueCents: 100_00 });
  });
  const { rerender, props } = setup({ report: report({ months: long }), month: '2026-02' });
  fireEvent.click(screen.getByRole('button', { name: '1 Jahr' }));
  expect(screen.getByRole('button', { name: '1 Jahr' }).getAttribute('aria-pressed')).toBe('true');
  rerender(<ChartCard {...props} month="2025-01" />);
  expect(screen.getByRole('button', { name: 'Alles' }).getAttribute('aria-pressed')).toBe('true');
});

test('the chart alone reports the hovered month', () => {
  const onHot = vi.fn();
  render(
    <PortfolioChart
      all={months}
      months={months}
      view="value"
      bars={false}
      filters={{ sales: false, dividends: false }}
      selected="2026-03"
      label="x"
      onHot={onHot}
      onPick={vi.fn()}
    />,
  );
  fireEvent.pointerMove(stage(), { clientX: 70 });
  expect(onHot).toHaveBeenLastCalledWith('2026-01');
  fireEvent.pointerLeave(stage());
  expect(onHot).toHaveBeenLastCalledWith(null);
});
