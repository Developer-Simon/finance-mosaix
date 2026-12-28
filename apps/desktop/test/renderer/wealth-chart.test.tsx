import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WealthPoint } from '@mosaix/core';
import { WealthChart } from '../../src/renderer/src/reports/WealthChart';
import { setLocale } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

beforeEach(() => setLocale('de'));

function point(month: string, cash: number, savings: number, deposit: number, cashCarried = false): WealthPoint {
  return {
    month,
    cashCents: cash,
    savingsCents: savings,
    depositCents: deposit,
    cashCarried,
    savingsCarried: false,
    deltaCents: null,
    averageExpenseCents: null,
    items: [],
  };
}

// Februar: Konten fortgeschrieben, Summe 27.500,00 €.
const points: WealthPoint[] = [
  point('2026-01', 240000, 2000000, 500000),
  point('2026-02', 250000, 2000000, 500000, true),
  point('2026-03', 280000, 2100000, 500000),
];

const stage = () => screen.getByTestId('wealth-stage');

beforeEach(() => {
  // Die Fläche ist 674 px breit und beginnt bei 0.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, width: 674, top: 0, right: 674, bottom: 250, height: 250, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => vi.restoreAllMocks());

test('moving the pointer reports the month below it, leaving reports none', () => {
  const onHot = vi.fn();
  render(<WealthChart points={points} kind="bars" table={false} selected="2026-03" onHot={onHot} />);
  fireEvent.pointerMove(stage(), { clientX: 70 });
  expect(onHot).toHaveBeenLastCalledWith('2026-01');
  fireEvent.pointerLeave(stage());
  expect(onHot).toHaveBeenLastCalledWith(null);
});

test('click and arrow keys pick a month and stop at the ends', () => {
  const onPick = vi.fn();
  render(<WealthChart points={points} kind="bars" table={false} selected="2026-03" onPick={onPick} />);
  fireEvent.click(stage(), { clientX: 70 });
  expect(onPick).toHaveBeenLastCalledWith('2026-01');
  fireEvent.keyDown(stage(), { key: 'ArrowLeft' });
  expect(onPick).toHaveBeenLastCalledWith('2026-02');
  onPick.mockClear();
  fireEvent.keyDown(stage(), { key: 'ArrowRight' });
  fireEvent.keyDown(stage(), { key: 'ArrowLeft', altKey: true }); // gehört der Kopfzeile
  expect(onPick).not.toHaveBeenCalled();
});

test('the selected month gets its band for bars and for lines', () => {
  const { rerender } = render(<WealthChart points={points} kind="bars" table={false} selected="2026-02" />);
  expect(document.querySelectorAll('.wl-band')).toHaveLength(1);
  rerender(<WealthChart points={points} kind="lines" table={false} selected="2026-02" />);
  expect(document.querySelectorAll('.wl-band')).toHaveLength(1);
});

test('an arrow key clears the pointer month before picking', () => {
  const onHot = vi.fn();
  const onPick = vi.fn();
  render(<WealthChart points={points} kind="bars" table={false} selected="2026-03" onHot={onHot} onPick={onPick} />);
  fireEvent.pointerMove(stage(), { clientX: 70 });
  expect(onHot).toHaveBeenLastCalledWith('2026-01');
  fireEvent.keyDown(stage(), { key: 'ArrowLeft' });
  expect(onHot).toHaveBeenLastCalledWith(null);
  expect(onPick).toHaveBeenLastCalledWith('2026-02');
});

test('without onPick the chart is no control', () => {
  render(<WealthChart points={points} kind="bars" table={false} selected="2026-03" />);
  expect(screen.queryByRole('slider')).toBeNull();
});

test('the tooltip names single amounts and the sum, also for lines', () => {
  render(<WealthChart points={points} kind="lines" table={false} selected="2026-03" tooltip />);
  fireEvent.pointerMove(stage(), { clientX: 660 });
  const tip = screen.getByTestId('wealth-tip');
  for (const text of ['März 2026', '2.800,00 €', '21.000,00 €', '5.000,00 €', '28.800,00 €']) {
    expect(tip.textContent).toContain(text);
  }
});

test('both displays stay mounted, only the chosen one is visible', () => {
  const { rerender } = render(<WealthChart points={points} kind="bars" table={false} selected="2026-03" />);
  const layers = [...document.querySelectorAll('.wl-layer')];
  expect(layers.map((l) => l.classList.contains('on'))).toEqual([true, false]);
  rerender(<WealthChart points={points} kind="lines" table={false} selected="2026-03" />);
  expect([...document.querySelectorAll('.wl-layer')]).toEqual(layers);
  expect(layers.map((l) => l.classList.contains('on'))).toEqual([false, true]);
});

test('the table lists every month with its sum and marks carried ones', () => {
  render(<WealthChart points={points} kind="bars" table selected="2026-03" />);
  expect(screen.getAllByRole('row')).toHaveLength(4);
  expect(screen.getByRole('row', { name: /Februar 2026.*fortgeschrieben.*27\.500,00 €/ })).toBeTruthy();
});
