import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WealthPoint, WealthReport } from '@mosaix/core';
import { WealthCard } from '../../src/renderer/src/reports/WealthCard';
import { formatEuro } from '../../src/renderer/src/reports/format';
import { setLocale, t } from '../../src/renderer/src/i18n';

beforeEach(() => {
  setLocale('de');
});

afterEach(() => {
  vi.restoreAllMocks();
});

const noPortfolio = { positions: 0, carriedPrices: 0, unpriced: 0 };

function point(overrides: Partial<WealthPoint> = {}): WealthPoint {
  return {
    month: '2026-12',
    cashCents: 1_000_000,
    savingsCents: 500_000,
    depositCents: 300_000,
    cashCarried: false,
    savingsCarried: false,
    portfolioCents: 200_000,
    portfolio: { positions: 2, carriedPrices: 0, unpriced: 0 },
    deltaCents: 193_020,
    averageExpenseCents: 250_000,
    items: [],
    ...overrides,
  };
}

function report(p: WealthPoint | null, overrides: Partial<WealthReport> = {}): WealthReport {
  return {
    points: p ? [p] : [],
    change: null,
    recorded: true,
    hasDeposits: true,
    hasPortfolio: true,
    ...overrides,
  };
}

test('the card shows month, sum, change and layers and opens net worth', async () => {
  const onOpen = vi.fn();
  const user = userEvent.setup();
  render(<WealthCard report={report(point())} onOpen={onOpen} />);

  const button = screen.getByRole('button', { name: /Vermögen, Dezember 2026/ });
  expect(button.textContent).toContain(formatEuro(2_000_000));
  expect(button.textContent).toContain('+1.930,20 € zum Vormonat');
  expect(button.textContent).toContain(formatEuro(1_000_000));
  expect(button.textContent).toContain(formatEuro(500_000));
  expect(button.textContent).toContain(formatEuro(300_000));
  expect(button.textContent).toContain(formatEuro(200_000));

  await user.click(button);
  expect(onOpen).toHaveBeenCalledTimes(1);
  button.focus();
  await user.keyboard('{Enter}');
  expect(onOpen).toHaveBeenCalledTimes(2);
});

test('a negative account leaves out the shares and its segment', () => {
  const { container } = render(
    <WealthCard report={report(point({ cashCents: -100_00, savingsCents: 200_00, depositCents: 0, portfolioCents: 400_00 }))} onOpen={vi.fn()} />,
  );
  expect(screen.getByRole('button').textContent).not.toContain('%');
  const segments = container.querySelectorAll('.wealth-mini-bar > span');
  // Konten sind negativ und fallen aus dem Balken; Tagesgeld und Depot bleiben.
  expect(segments).toHaveLength(2);
});

test('the shares are shown next to the layers when every layer is positive', () => {
  render(<WealthCard report={report(point({ cashCents: 100_00, savingsCents: 0, depositCents: 300_00, portfolioCents: 400_00 }))} onOpen={vi.fn()} />);
  const text = screen.getByRole('button').textContent ?? '';
  expect(text).toContain('12,5 %');
  expect(text).toContain('37,5 %');
  expect(text).toContain('50,0 %');
});

test('carried prices are named', () => {
  render(<WealthCard report={report(point({ portfolio: { positions: 4, carriedPrices: 3, unpriced: 0 } }))} onOpen={vi.fn()} />);
  expect(screen.getByRole('button').textContent).toContain('3 Kurse fortgeschrieben');
});

test('an incomplete month says why the change is missing', () => {
  render(<WealthCard report={report(point({ cashCarried: true, deltaCents: null }))} onOpen={vi.fn()} />);
  expect(screen.getByRole('button').textContent).toContain(t('wealth.missing'));
});

test('without deposits and portfolio, or without a point, there is no card', () => {
  const none = render(<WealthCard report={report(point(), { hasDeposits: false, hasPortfolio: false })} onOpen={vi.fn()} />);
  expect(none.container.textContent).toBe('');
  none.unmount();

  const empty = render(<WealthCard report={report(null)} onOpen={vi.fn()} />);
  expect(empty.container.textContent).toBe('');
});
