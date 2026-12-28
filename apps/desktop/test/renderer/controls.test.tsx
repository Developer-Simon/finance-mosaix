import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import { collapsedShape, parentOf } from '../../src/renderer/src/reports/sankeyMorph';
import { currentMonth } from '../../src/renderer/src/ledger/shortcuts';
import { MonthPicker } from '../../src/renderer/src/shell/MonthPicker';
import { AnimatedNumber } from '../../src/renderer/src/ui/AnimatedNumber';
import { SelectMenu } from '../../src/renderer/src/ui/SelectMenu';

afterEach(() => vi.unstubAllGlobals());

const reports = (months: string[]) => ({ months: vi.fn(async () => ({ months })) }) as unknown as ReportsApi;

test('the month picker marks months with bookings and jumps to the chosen one', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<MonthPicker month="2026-06" onChange={onChange} reports={reports(['2025-03', '2026-06'])} />);
  await user.click(screen.getByRole('button', { name: 'Juni 2026' }));
  expect(await screen.findByRole('button', { name: 'Juni 2026, enthält Buchungen' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mai 2026' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Vorjahr' }));
  await user.click(screen.getByRole('button', { name: 'März 2025, enthält Buchungen' }));
  expect(onChange).toHaveBeenCalledWith('2025-03');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('the month picker is operable by keyboard across year borders', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<MonthPicker month="2026-01" onChange={onChange} reports={reports([])} />);
  const trigger = screen.getByRole('button', { name: 'Januar 2026' });
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Januar 2026');

  await user.keyboard('{ArrowLeft}');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Dezember 2025');
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith('2025-12');
  expect(document.activeElement).toBe(trigger);
});

test('the select menu opens, moves and picks by keyboard and closes on escape', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const choices = [{ value: 'a', label: 'Alle' }, { value: 'b', label: 'Giro' }];
  render(<SelectMenu label="Konto" value="a" choices={choices} onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'Konto: Alle' });
  trigger.focus();
  await user.keyboard('{Enter}{Escape}');
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  expect(document.activeElement).toBe(trigger);

  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  expect(onChange).toHaveBeenCalledWith('b');
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
});

test('the menu list is placed in window coordinates even inside a filtered panel', async () => {
  // Eine Fläche mit backdrop-filter ist der Ursprung von position: fixed: sie ist hier um 828 px nach rechts verschoben.
  const panelLeft = 828;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const rect = (left: number, width: number, height: number) => ({ left, top: 0, right: left + width, bottom: height, width, height, x: left, y: 0, toJSON() {} });
    if (this.classList.contains('select-list')) return rect(panelLeft + (parseFloat(this.style.left) || 0), 212, 100) as DOMRect;
    if (this.classList.contains('select-trigger')) return rect(1089, 100, 30) as DOMRect;
    return rect(0, 0, 0) as DOMRect;
  });
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 });
  render(<SelectMenu label="Buchungen ab" value="a" choices={[{ value: 'a', label: 'April 2026' }]} onChange={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Buchungen ab: April 2026' }));
  // Rechte Kante 1200 - 212 - 8 = 980 im Fenster, also 980 - 828 relativ zur Fläche.
  await waitFor(() => expect((document.querySelector('.select-list') as HTMLElement).style.left).toBe(`${980 - panelLeft}px`));
});

test('numbers count from the shown value to the new one', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const format = (n: number) => `${n}`;
  const { container, rerender } = render(<AnimatedNumber value={100} format={format} />);
  expect(container.textContent).toBe('100');

  rerender(<AnimatedNumber value={300} format={format} />);
  act(() => frames.shift()!(1000));
  act(() => frames.shift()!(1150));
  const midway = Number(container.textContent);
  expect(midway).toBeGreaterThan(100);
  expect(midway).toBeLessThan(300);
  act(() => frames.shift()!(1300));
  expect(container.textContent).toBe('300');
});

test('numbers jump with reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const format = (n: number) => `${n}`;
  const { container, rerender } = render(<AnimatedNumber value={100} format={format} />);
  rerender(<AnimatedNumber value={300} format={format} />);
  expect(container.textContent).toBe('300');
});

test('sankey children grow out of their group', () => {
  expect(parentOf('cat:7:70')).toBe('cat:7');
  expect(parentOf('cat:7>cat:7:70')).toBe('cat:7');
  expect(parentOf('kept')).toBe('saved');
  expect(parentOf('income>cat:7')).toBeNull();
  expect(parentOf('cat:7')).toBeNull();

  const group = { x: 100, y: 50, width: 12, height: 40 };
  expect(collapsedShape('cat:7:70', { x: 500, y: 200, width: 12, height: 20 }, group)).toMatchObject({ x: 100, y: 90, height: 20 });
  expect(collapsedShape('cat:7>cat:7:70', { x1: 1, x2: 2, y1: 60, y2: 200 }, group)).toMatchObject({ x1: 112, x2: 112, y2: 60 });
});

test('„Heute“ im Monatsraster springt zum laufenden Monat', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<MonthPicker month="2020-01" onChange={onChange} reports={reports([])} />);
  await user.click(screen.getByRole('button', { name: 'Januar 2020' }));
  await user.click(screen.getByRole('button', { name: 'Heute' }));
  expect(onChange).toHaveBeenCalledWith(currentMonth());
});
