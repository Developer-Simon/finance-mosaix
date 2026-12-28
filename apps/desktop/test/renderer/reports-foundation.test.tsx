import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import * as echartsCore from 'echarts/core';
import { expect, test, vi } from 'vitest';
import { ApiError, createApi } from '../../src/renderer/src/api/client';
import { createReportsApi } from '../../src/renderer/src/api/reports';
import { readPalette } from '../../src/renderer/src/reports/chartTheme';
import {
  formatChange,
  formatEuro,
  formatEuroSigned,
  formatEuroWhole,
  formatMonthShort,
  formatPercent,
} from '../../src/renderer/src/reports/format';
import { Chart } from '../../src/renderer/src/reports/Chart';
import { useReport } from '../../src/renderer/src/reports/useReport';
import { setLocale } from '../../src/renderer/src/i18n';

const chart = vi.hoisted(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() }));
vi.mock('echarts/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('echarts/core')>()),
  init: vi.fn(() => chart),
}));

test('reports client builds the paths', async () => {
  const calls: string[] = [];
  const request = vi.fn(async (method: string, path: string) => {
    calls.push(`${method} ${path}`);
    return {} as never;
  });
  const reports = createReportsApi(request, 'privat');

  await reports.overview('2026-06');
  await reports.trend({ from: '2026-01', to: '2026-06', accountId: 2, categoryId: 7 });
  await reports.trend({ from: '2026-01', to: '2026-06' });
  await reports.flow({ from: '2026-04', to: '2026-06' });
  await reports.wealth({ from: '2026-01', to: '2026-06' });
  await createReportsApi(request, 'mein buch').flow({ from: '2026-04', to: '2026-06' });

  expect(calls).toEqual([
    'GET /api/books/privat/reports/overview?month=2026-06',
    'GET /api/books/privat/reports/trend?from=2026-01&to=2026-06&accountId=2&categoryId=7',
    'GET /api/books/privat/reports/trend?from=2026-01&to=2026-06',
    'GET /api/books/privat/reports/flow?from=2026-04&to=2026-06',
    'GET /api/books/privat/reports/wealth?from=2026-01&to=2026-06',
    'GET /api/books/mein%20buch/reports/flow?from=2026-04&to=2026-06',
  ]);
});

test('Api.reports(bookId) serves the same interface', async () => {
  const fetchFn = vi.fn(async () => new Response(JSON.stringify({ points: [] }), { status: 200 }));
  const api = createApi({ apiBase: 'http://127.0.0.1:1', token: 'tok' }, fetchFn as unknown as typeof fetch);
  expect(await api.reports('privat').trend({ from: '2026-01', to: '2026-02' })).toEqual({ points: [] });
  const [url] = fetchFn.mock.calls[0]! as unknown as [string, RequestInit];
  expect(url).toBe('http://127.0.0.1:1/api/books/privat/reports/trend?from=2026-01&to=2026-02');
});

test('readPalette reads the css variables', () => {
  const palette = readPalette(() => '#123456');
  expect(palette.income).toBe('#123456');
  expect(palette.series).toHaveLength(6);
  expect(palette.series.every((c) => c === '#123456')).toBe(true);
});

test('wealth formats: whole euros and signed changes', () => {
  expect(formatEuroWhole(8_000_000)).toBe('80.000 €');
  expect(formatEuroSigned(85_300)).toBe('+853,00 €');
  expect(formatEuroSigned(-1_820)).toBe('\u221218,20 €');
  expect(formatEuroSigned(0)).toBe('0,00 €');
});

test('format helpers', () => {
  expect(formatEuro(-123456)).toBe('-1.234,56 €');
  expect(formatEuro(0)).toBe('0,00 €');
  expect(formatPercent(0.369)).toBe('36,9 %');
  expect(formatChange(0.02122)).toBe('+2,1 %');
  expect(formatChange(-0.03)).toBe('\u22123,0 %');
  expect(formatChange(null)).toBe('–');
  expect(formatChange(0)).toBe('±0,0 %');
  setLocale('en');
  expect(formatPercent(0.369)).toBe('36.9 %');
  expect(formatMonthShort('2026-06')).toBe('Jun');
  setLocale('de');
});

test('useReport drops stale answers', async () => {
  let resolveFirst!: (value: string) => void;
  const first = () => new Promise<string>((resolve) => { resolveFirst = resolve; });
  const second = () => Promise.resolve('neu');
  const { result, rerender } = renderHook(
    ({ load, key }: { load: () => Promise<string>; key: number }) => useReport(load, [key]),
    { initialProps: { load: first, key: 1 } },
  );
  rerender({ load: second, key: 2 });
  await waitFor(() => expect(result.current.data).toBe('neu'));
  await act(async () => resolveFirst('alt'));
  expect(result.current.data).toBe('neu');
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBeNull();
});

test('useReport turns a failure into its localised text', async () => {
  const failing = () => Promise.reject(new ApiError(401, 'wrong_password', 'x'));
  const { result } = renderHook(() => useReport(failing, []));
  await waitFor(() => expect(result.current.error).toBe('Falsches Passwort'));
  expect(result.current.loading).toBe(false);
  expect(result.current.data).toBeNull();
});

test('Chart renders an accessible svg container and disposes', () => {
  const { unmount, rerender } = render(<Chart option={{ series: [] }} ariaLabel="Verlauf" height={200} />);
  expect(screen.getByRole('img', { name: 'Verlauf' })).toBeTruthy();
  expect(echartsCore.init).toHaveBeenCalledWith(expect.any(HTMLElement), undefined, { renderer: 'svg' });

  const next = { series: [{ type: 'bar' }] };
  rerender(<Chart option={next} ariaLabel="Verlauf" height={200} />);
  expect(chart.setOption).toHaveBeenLastCalledWith(next, { notMerge: true });

  expect(chart.dispose).not.toHaveBeenCalled();
  unmount();
  expect(chart.dispose).toHaveBeenCalledTimes(1);
});
