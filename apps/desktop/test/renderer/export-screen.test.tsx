import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ExportPreview, ExportSummary, ExportWarning } from '@mosaix/core/export';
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

const previewFor = (summary: ExportSummary): ExportPreview => ({
  fileName: summary.fileName,
  sheets: summary.sheets.map((sheet) => ({
    name: sheet.name,
    month: sheet.month,
    bookings: sheet.bookings,
    columns: ['A', 'B', '…'],
    rows: [{ label: '1', cells: [{ text: 'Gehalt' }, { text: '…' }] }],
  })),
});

function fakeApi(opts: { years: number[]; summary: ExportSummary; preview?: ExportPreview }) {
  return {
    years: vi.fn(async () => opts.years),
    summary: vi.fn(async (year: number, withBookings: boolean) => ({
      ...opts.summary,
      year,
      withBookings,
      fileName: `Haushaltsbuch ${year}${withBookings ? '' : ' (Vorlage)'}.xlsx`,
    })),
    preview: vi.fn(async () => opts.preview ?? previewFor(opts.summary)),
    file: vi.fn(async () => new Uint8Array([1, 2, 3])),
  };
}

const twoSheets: ExportPreview = {
  fileName: 'Haushaltsbuch 2026.xlsx',
  sheets: [
    {
      name: 'Januar',
      month: '2026-01',
      bookings: 0,
      columns: ['A', 'B', 'C', '…'],
      rows: [{ label: '1', cells: [{ text: 'Januar-Zeile' }, { text: '' }, { text: '' }] }],
    },
    {
      name: 'Februar',
      month: '2026-02',
      bookings: 3,
      columns: ['A', 'B', 'C'],
      rows: [
        {
          label: '1',
          cells: [
            { text: 'Februar-Zeile', bold: true },
            { text: '=SUM(B1:B3)', formula: true },
            { text: '' },
          ],
        },
      ],
    },
  ],
};

test('the first month with bookings is selected and formulas are marked', async () => {
  const summary = { ...summary2026, sheets: summary2026.sheets.slice(0, 2) };
  const { container } = render(
    <ExportScreen api={fakeApi({ years: [2026], summary, preview: twoSheets })} save={vi.fn()} />,
  );
  const february = await screen.findByRole('tab', { name: 'Februar' });
  expect(february.getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('tab', { name: 'Januar' }).getAttribute('aria-selected')).toBe('false');
  expect(container.querySelector('.xc.f')?.textContent).toBe('=SUM(B1:B3)');
});

test('clicking a sheet tab shows its rows', async () => {
  const summary = { ...summary2026, sheets: summary2026.sheets.slice(0, 2) };
  render(<ExportScreen api={fakeApi({ years: [2026], summary, preview: twoSheets })} save={vi.fn()} />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Januar' }));
  expect(screen.getByText('Januar-Zeile')).toBeTruthy();
  expect(screen.queryByText('Februar-Zeile')).toBeNull();
});

test('arrow keys move between sheet tabs', async () => {
  const summary = { ...summary2026, sheets: summary2026.sheets.slice(0, 2) };
  render(<ExportScreen api={fakeApi({ years: [2026], summary, preview: twoSheets })} save={vi.fn()} />);
  const february = await screen.findByRole('tab', { name: 'Februar' });
  february.focus();
  await userEvent.keyboard('{ArrowLeft}');
  expect(screen.getByRole('tab', { name: 'Januar' }).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Januar' }));
});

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
