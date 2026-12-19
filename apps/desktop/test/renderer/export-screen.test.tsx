import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ExportSummary, ExportWarning } from '@mosaix/core/export';
import { ExportScreen } from '../../src/renderer/src/export/ExportScreen';

const MONTHS = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

const summary2026: ExportSummary = {
  fileName: 'Haushaltsbuch 2026.xlsx',
  year: 2026,
  withBookings: true,
  sheets: MONTHS.map((name, i) => ({
    name: `${name} 2026`,
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    bookings: i === 5 ? 12 : 3,
  })),
  bookings: 12 + 11 * 3,
  warnings: [],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

function fakeApi(opts: { years: number[]; summary: ExportSummary }) {
  return {
    years: vi.fn(async () => opts.years),
    summary: vi.fn(async (year: number, withBookings: boolean) => ({
      ...opts.summary,
      year,
      withBookings,
      fileName: `Haushaltsbuch ${year}${withBookings ? '' : ' (Vorlage)'}.xlsx`,
    })),
    file: vi.fn(async () => new Uint8Array([1, 2, 3])),
  };
}

test('shows the preview and saves the file', async () => {
  const save = vi.fn(async () => 'saved' as const);
  render(<ExportScreen api={fakeApi({ years: [2026, 2027], summary: summary2026 })} save={save} />);
  expect(await screen.findByText('Vorschau · Haushaltsbuch 2026.xlsx')).toBeTruthy();
  expect(screen.getByText('Juni 2026')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Excel-Datei erzeugen …' }));
  expect(save).toHaveBeenCalledWith('Haushaltsbuch 2026.xlsx', expect.any(Uint8Array));
  expect(await screen.findByText('Gespeichert: Haushaltsbuch 2026.xlsx')).toBeTruthy();
});

test('a future year defaults to the empty template; cancel shows nothing', async () => {
  const api = fakeApi({ years: [2026, 2027], summary: summary2026 });
  const save = vi.fn(async () => 'canceled' as const);
  render(<ExportScreen api={api} save={save} />);
  const next = await screen.findByRole('button', { name: 'Nächstes Jahr' });
  await waitFor(() => expect((next as HTMLButtonElement).disabled).toBe(false));
  await userEvent.click(next);
  expect((next as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(api.summary).toHaveBeenLastCalledWith(2027, false, 'de'));
  await userEvent.click(screen.getByRole('button', { name: 'Excel-Datei erzeugen …' }));
  expect(screen.queryByText(/Gespeichert/)).toBeNull();
});

test('warnings are listed', async () => {
  const warning: ExportWarning = { code: 'lines_merged', month: '2026-06', count: 2 };
  render(
    <ExportScreen
      api={fakeApi({ years: [2026], summary: { ...summary2026, warnings: [warning] } })}
      save={vi.fn()}
    />,
  );
  expect(await screen.findByText('Juni 2026: 2 Buchungen haben mehrere Teilzeilen derselben Kategorie, sie stehen zusammengefasst in einer Zelle.')).toBeTruthy();
});
