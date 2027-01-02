import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PerformanceParts, PortfolioMonth, PortfolioPosition, PortfolioReport } from '@mosaix/core';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ChartCard } from '../../src/renderer/src/portfolio/ChartCard';
import type { Filters, View } from '../../src/renderer/src/portfolio/chartModel';
import { PositionTable, type PositionTableProps } from '../../src/renderer/src/portfolio/PositionTable';
import { setLocale } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

const NO_FILTERS: Filters = { sales: false, dividends: false };
const BOTH: Filters = { sales: true, dividends: true };
const UNITS = 100_000_000;

const zero: PerformanceParts = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };

/** Position mit Bestand; Kurs 2 Euro, sofern nichts anderes steht. */
function pos(id: number, over: Partial<PortfolioPosition> = {}): PortfolioPosition {
  return {
    security: { id, name: `Fonds ${id}`, isin: null, symbol: null, excelCode: null, sortOrder: id },
    quantity: UNITS,
    price: { micro: 2_000_000, month: '2026-12', kind: 'actual' },
    valueCents: 20_000,
    investCents: 15_000,
    performance: { gainCents: 5_000, realisedCents: 0, dividendCents: 0, investCents: 15_000, soldInvestCents: 0 },
    dividends12Cents: 0,
    estimated: false,
    depots: [{ depotId: null, name: null, quantity: UNITS, investCents: 15_000 }],
    history: [],
    lastSale: null,
    priceExpression: null,
    ...over,
  };
}

/** Drei aktive Positionen: Fonds 1 und 2 mit Kurs, Fonds 3 ohne Kurs. */
function activeReport(): PortfolioReport & { month: string } {
  return {
    month: '2026-03',
    months: [],
    positions: [pos(1), pos(2, { price: { micro: 3_000_000, month: '2026-03', kind: 'actual' } }), pos(3, { price: null, valueCents: 0 })],
    missingPrices: 1,
    withoutInvest: [],
  };
}

function renderTable(over: Partial<PositionTableProps> = {}) {
  const props: PositionTableProps = {
    report: activeReport(),
    view: 'value',
    filters: NO_FILTERS,
    selected: null,
    pending: new Map(),
    errors: new Map(),
    onSelect: vi.fn(),
    onPrice: vi.fn(),
    onInvest: vi.fn(),
    ...over,
  };
  const view = render(<PositionTable {...props} />);
  return { ...view, props };
}

const priceInput = (name: string) => screen.getByRole('textbox', { name: `Kurs ${name}` });
const priceButton = (name: string) => screen.getByRole('button', { name: `Kurs ${name} ändern` });

beforeEach(() => {
  setLocale('de');
});

describe('Positionen: Tastatur im Kursfeld', () => {
  test('Enter speichert und geht eine Zeile weiter', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 1'));
    await user.clear(priceInput('Fonds 1'));
    await user.type(priceInput('Fonds 1'), '=214,76/95');
    await user.keyboard('{Enter}');
    expect(props.onPrice).toHaveBeenCalledWith(1, '=214,76/95', '2026-03');
    expect(document.activeElement).toBe(priceInput('Fonds 2'));
  });

  test('Tab geht weiter, Umschalt+Tab zurück; unverändert wird nicht gespeichert', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 2'));
    await user.keyboard('{Tab}');
    expect(props.onPrice).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(priceInput('Fonds 3'));
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(priceInput('Fonds 2'));
  });

  test('nach der letzten Zeile endet die Eingabe', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 3'));
    await user.type(priceInput('Fonds 3'), '7');
    await user.keyboard('{Tab}');
    expect(props.onPrice).toHaveBeenCalledWith(3, '7', '2026-03');
    expect(screen.queryByRole('textbox', { name: 'Kurs Fonds 3' })).toBeNull();
  });

  test('Escape verwirft ohne Speichern', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 1'));
    await user.clear(priceInput('Fonds 1'));
    await user.type(priceInput('Fonds 1'), '99');
    await user.keyboard('{Escape}');
    expect(props.onPrice).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Kurs Fonds 1' })).toBeNull();
  });

  test('leer ohne Kurs wird nicht gespeichert, leer bei vorhandenem Kurs als leerer Text', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 3'));
    await user.keyboard('{Enter}');
    expect(props.onPrice).not.toHaveBeenCalled();

    await user.click(priceButton('Fonds 1'));
    await user.clear(priceInput('Fonds 1'));
    await user.keyboard('{Enter}');
    expect(props.onPrice).toHaveBeenCalledWith(1, '', '2026-03');
  });

  test('ungültig bleibt mit Fokus, markiert und mit Meldung', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 1'));
    await user.clear(priceInput('Fonds 1'));
    await user.type(priceInput('Fonds 1'), '0');
    await user.keyboard('{Enter}');
    expect(props.onPrice).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(priceInput('Fonds 1'));
    expect(priceInput('Fonds 1').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte einen Kurs über 0 eingeben')).not.toBeNull();
  });

  test('Klick woandershin verwirft Ungültiges und speichert Gültiges', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(priceButton('Fonds 1'));
    await user.clear(priceInput('Fonds 1'));
    await user.type(priceInput('Fonds 1'), 'abc');
    await user.click(document.body);
    expect(props.onPrice).not.toHaveBeenCalled();

    await user.click(priceButton('Fonds 2'));
    await user.clear(priceInput('Fonds 2'));
    await user.type(priceInput('Fonds 2'), '5');
    await user.click(document.body);
    expect(props.onPrice).toHaveBeenCalledWith(2, '5', '2026-03');
  });

  test('a refused price shows its error on its own row', () => {
    const errors = new Map([[2, 'Etwas ist schiefgelaufen: nope']]);
    renderTable({ errors });
    const row = screen.getByRole('row', { name: /Fonds 2/ });
    expect(within(row).getByRole('alert').textContent).toBe('Etwas ist schiefgelaufen: nope');
    expect(within(screen.getByRole('row', { name: /Fonds 1/ })).queryByRole('alert')).toBeNull();
  });

  test('a sold position is folded and opens on request', async () => {
    const user = userEvent.setup();
    const sold = pos(9, { quantity: 0, valueCents: 0, lastSale: '2026-02-10', security: { id: 9, name: 'Alt', isin: null, symbol: null, excelCode: null, sortOrder: 9 } });
    renderTable({ report: { ...activeReport(), positions: [...activeReport().positions, sold] } });
    expect(screen.queryByRole('button', { name: 'Kurs Alt ändern' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '1 verkaufte Position' }));
    expect(screen.getByRole('button', { name: 'Kurs Alt ändern' })).not.toBeNull();
  });
});

test('a price on an opened sold position is saved with its id, input and month', async () => {
  const user = userEvent.setup();
  const sold = pos(9, { quantity: 0, valueCents: 0, lastSale: '2026-02-10', security: { id: 9, name: 'Alt', isin: null, symbol: null, excelCode: null, sortOrder: 9 } });
  const { props } = renderTable({ report: { ...activeReport(), positions: [...activeReport().positions, sold] } });
  await user.click(screen.getByRole('button', { name: '1 verkaufte Position' }));
  await user.click(screen.getByRole('button', { name: 'Kurs Alt ändern' }));
  await user.clear(priceInput('Alt'));
  await user.type(priceInput('Alt'), '8');
  await user.keyboard('{Enter}');
  expect(props.onPrice).toHaveBeenCalledWith(9, '8', '2026-03');
});

test('an emptied price shows a dash until it is saved', () => {
  renderTable({ pending: new Map([[1, '']]) });
  expect(priceButton('Fonds 1').textContent).toBe('–');
});

describe('Positionen: Summen und Ansichten', () => {
  const sumCell = (container: HTMLElement, index: number) => {
    const row = container.querySelector('tr.pf-sum');
    return row?.querySelectorAll('td')[index]?.firstChild?.textContent ?? '';
  };

  /** Ein Monat mit verkaufter Position und fehlendem Invest, damit alle Summen greifen. */
  function fullReport(): PortfolioReport & { month: string } {
    const sold = pos(2, {
      quantity: 0, valueCents: 0, price: null, lastSale: '2026-11-05',
      performance: { gainCents: 0, realisedCents: 2_000, dividendCents: 0, investCents: 0, soldInvestCents: 4_000 },
      security: { id: 2, name: 'Verkauft', isin: null, symbol: null, excelCode: null, sortOrder: 2 },
    });
    const active = pos(1, {
      dividends12Cents: 300,
      performance: { gainCents: 5_000, realisedCents: 1_000, dividendCents: 300, investCents: 15_000, soldInvestCents: 0 },
    });
    const unknown = pos(3, { performance: null, investCents: 0, valueCents: 0, price: null });
    const month: PortfolioMonth = {
      month: '2026-12', valueCents: 20_000, investCents: 15_000, flowCents: 0, priceChangeCents: null, dividendCents: 300,
      performance: { gainCents: 5_000, realisedCents: 3_000, dividendCents: 300, investCents: 15_000, soldInvestCents: 4_000 },
      unpriced: 1, withoutInvest: 1, incomplete: 2,
    };
    return { month: '2026-12', months: [month], positions: [active, sold, unknown], missingPrices: 1, withoutInvest: [3] };
  }

  test.each<[View, Filters]>([
    ['value', NO_FILTERS],
    ['performance', NO_FILTERS],
    ['performance', { sales: true, dividends: false }],
    ['performance', { sales: false, dividends: true }],
    ['performance', BOTH],
    ['dividends', NO_FILTERS],
  ])('the total equals the headline in %s with %j', (view, filters) => {
    const report = fullReport();
    const { container } = render(
      <>
        <ChartCard report={report} month="2026-12" view={view} onView={vi.fn()} filters={filters} onFilters={vi.fn()} onPick={vi.fn()} />
        <PositionTable report={report} view={view} filters={filters} selected={null} pending={new Map()} errors={new Map()} onSelect={vi.fn()} onPrice={vi.fn()} onInvest={vi.fn()} />
      </>,
    );
    const headline = screen.getByTestId('portfolio-head-value').textContent;
    // Spalte 4 ist der Wert, Spalte 5 die letzte Spalte der Ansicht.
    expect(sumCell(container, view === 'value' ? 4 : 5)).toBe(headline);
  });

  test('the value column sums sold positions too', () => {
    const { container } = render(
      <PositionTable report={fullReport()} view="value" filters={NO_FILTERS} selected={null} pending={new Map()} errors={new Map()} onSelect={vi.fn()} onPrice={vi.fn()} onInvest={vi.fn()} />,
    );
    expect(sumCell(container, 4)).toBe('200,00 €');
  });
});

describe('Positionen: Zeile und Verlauf', () => {
  const history = (...euro: number[]) => euro.map((e, i) => ({ month: `2026-0${i + 1}`, micro: e * 1_000_000 }));
  const sparkOf = (name: string) => screen.getByRole('button', { name }).closest('tr')!.querySelector('.pf-spark')!;

  test('ein Klick irgendwo in der Zeile öffnet das Wertpapier, das Kursfeld nicht', async () => {
    const user = userEvent.setup();
    const { props } = renderTable();
    await user.click(screen.getByRole('button', { name: 'Fonds 1' }).closest('tr')!.querySelectorAll('td')[2]!);
    expect(props.onSelect).toHaveBeenCalledWith(1);
    vi.mocked(props.onSelect).mockClear();
    await user.click(priceButton('Fonds 2'));
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  test('der Verlauf hat eine Startlinie und ist nach Gewinn oder Verlust gefärbt', () => {
    renderTable({
      report: { ...activeReport(), positions: [pos(1, { history: history(10, 8, 12) }), pos(2, { history: history(10, 12, 9) })] },
    });
    expect(sparkOf('Fonds 1').getAttribute('class')).toContain('up');
    expect(sparkOf('Fonds 2').getAttribute('class')).toContain('down');
    expect(sparkOf('Fonds 1').querySelector('.pf-spark-start')).not.toBeNull();
  });
});

test('tauschen Positionen beim Monatswechsel die Plätze, gleiten ihre Zeilen', () => {
  const animate = vi.fn();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) { return this.parentElement ? Array.from(this.parentElement.children).indexOf(this) * 56 : 0; },
  });
  try {
    const { rerender, props } = renderTable();
    expect(animate).not.toHaveBeenCalled();
    rerender(<PositionTable {...props} report={{ ...props.report, positions: [...props.report.positions].reverse() }} />);
    expect(animate).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    delete (HTMLElement.prototype as { offsetTop?: unknown }).offsetTop;
  }
});

describe('Positionen: verkauft', () => {
  const soldPos = (performance: PerformanceParts | null) => pos(9, {
    quantity: 0, valueCents: 0, price: null, lastSale: '2026-02-10', performance,
    security: { id: 9, name: 'Alt', isin: null, symbol: null, excelCode: null, sortOrder: 9 },
  });

  async function soldCell(performance: PerformanceParts | null, view: View) {
    const { container } = renderTable({ view, report: { ...activeReport(), positions: [soldPos(performance)] } });
    await userEvent.click(container.querySelector<HTMLButtonElement>('tr.pf-sold button')!);
    return container.querySelector('tr[data-card="9"]')!.querySelectorAll('td')[5]!;
  }

  test.each<View>(['value', 'performance'])('in %s steht der realisierte Gewinn, ohne Filter „Verkäufe“', async (view) => {
    const cell = await soldCell({ ...zero, realisedCents: 2_000, soldInvestCents: 4_000 }, view);
    expect(cell.textContent).toContain('20,00');
    expect(cell.textContent).toContain('realisiert');
    expect(cell.textContent).toContain('50');
  });

  test('ein Verlust trägt Minus und Verlustfarbe', async () => {
    const cell = await soldCell({ ...zero, realisedCents: -1_000, soldInvestCents: 4_000 }, 'value');
    expect(cell.textContent).toMatch(/[-−]10,00/);
    expect(cell.querySelector('span')!.className).not.toBe('');
  });

  test('ohne bekannten Einsatz bleibt „Invest nachtragen“', async () => {
    const cell = await soldCell(null, 'value');
    expect(cell.querySelector('button')).toBeTruthy();
    expect(cell.textContent).not.toContain('realisiert');
  });
});
