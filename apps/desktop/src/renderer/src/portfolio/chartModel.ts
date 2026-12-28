import type { PerformanceParts, PortfolioMonth } from '@mosaix/core';
import type { EChartsCoreOption } from 'echarts/core';
import type { MessageKey } from '../i18n';
import type { Palette } from '../reports/chartTheme';
import { formatChange, formatEuro, formatEuroSigned, formatEuroWhole, formatMonthShort } from '../reports/format';
import { PLOT, type Scale } from '../reports/wealthModel';

export type View = 'value' | 'performance' | 'dividends';

/** Welche Teile in die Performance eingerechnet werden. */
export interface Filters { sales: boolean; dividends: boolean }

type PartKey = 'prices' | 'sales' | 'dividends';

export interface PerformanceTotals { totalCents: number; baseCents: number }

/** Performance eines Monats mit den gewählten Teilen; die Basis enthält verkaufte Positionen nur mit Verkäufen. */
export function performanceOf(parts: PerformanceParts, f: Filters): PerformanceTotals {
  return {
    totalCents: parts.gainCents + (f.sales ? parts.realisedCents : 0) + (f.dividends ? parts.dividendCents : 0),
    baseCents: parts.investCents + (f.sales ? parts.soldInvestCents : 0),
  };
}

/** Ordinalzahl eines Monats, damit Abstände zwischen Monaten zählen. */
const ordinal = (month: string): number => {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return year * 12 + index;
};

/**
 * Balken je Monat. Performance: Änderung jedes Teils zum Vormonat; der erste Monat hat keinen Balken.
 * Dividenden: der Betrag je Monat.
 */
export function barsOf(
  months: PortfolioMonth[],
  view: 'performance' | 'dividends',
  f: Filters,
): { month: string; parts: { key: PartKey; cents: number }[] }[] {
  if (view === 'dividends') {
    return months.map((m) => ({ month: m.month, parts: [{ key: 'dividends', cents: m.dividendCents }] }));
  }
  return months.slice(1).map((cur, k) => {
    const prev = months[k]!.performance;
    const now = cur.performance;
    const parts: { key: PartKey; cents: number }[] = [{ key: 'prices', cents: now.gainCents - prev.gainCents }];
    if (f.sales) parts.push({ key: 'sales', cents: now.realisedCents - prev.realisedCents });
    if (f.dividends) parts.push({ key: 'dividends', cents: now.dividendCents - prev.dividendCents });
    return { month: cur.month, parts };
  });
}

/** Dividenden und Verkaufsgewinn des Jahres bis zum Monat; Verkaufsgewinn ab dem Stand im Dezember des Vorjahres. */
export function yearTotals(months: PortfolioMonth[], month: string): { dividendCents: number; realisedCents: number } {
  const year = month.slice(0, 4);
  const upTo = months.filter((m) => m.month.slice(0, 4) === year && m.month <= month);
  const dividendCents = upTo.reduce((sum, m) => sum + m.dividendCents, 0);

  const at = months.filter((m) => m.month <= month).at(-1);
  const december = months.find((m) => m.month === `${Number(year) - 1}-12`);
  const realisedCents = at ? at.performance.realisedCents - (december?.performance.realisedCents ?? 0) : 0;
  return { dividendCents, realisedCents };
}

/** Dividenden der zwölf Monate bis einschließlich des Monats. */
export function lastTwelve(months: PortfolioMonth[], month: string): number {
  const end = ordinal(month);
  return months
    .filter((m) => ordinal(m.month) > end - 12 && ordinal(m.month) <= end)
    .reduce((sum, m) => sum + m.dividendCents, 0);
}

/** Die gezeigten Monate: „1 Jahr“ sind die letzten zwölf, „Alles“ alle. */
export function visibleMonths(months: PortfolioMonth[], range: 'year' | 'all'): PortfolioMonth[] {
  return range === 'year' ? months.slice(-12) : months;
}

/** Zahlen der Tabelle, neueste Monate zuerst; die Spalten ohne Monat. */
export function tableOf(
  months: PortfolioMonth[],
  view: View,
  f: Filters,
): { columns: MessageKey[]; rows: { month: string; cells: string[] }[] } {
  const dash = '–';
  const columns: Record<View, { key: MessageKey; cell: (m: PortfolioMonth) => string }[]> = {
    value: [
      { key: 'portfolio.col.value', cell: (m) => formatEuro(m.valueCents) },
      { key: 'portfolio.col.invest', cell: (m) => formatEuro(m.investCents) },
      { key: 'portfolio.col.prices', cell: (m) => (m.priceChangeCents === null ? dash : formatEuroSigned(m.priceChangeCents)) },
      { key: 'portfolio.col.flows', cell: (m) => (m.priceChangeCents === null ? dash : formatEuroSigned(m.flowCents)) },
    ],
    performance: [
      { key: 'portfolio.col.priceGain', cell: (m) => formatEuroSigned(m.performance.gainCents) },
      ...(f.sales ? [{ key: 'portfolio.col.sales' as const, cell: (m: PortfolioMonth) => formatEuroSigned(m.performance.realisedCents) }] : []),
      ...(f.dividends ? [{ key: 'portfolio.col.dividends' as const, cell: (m: PortfolioMonth) => formatEuroSigned(m.performance.dividendCents) }] : []),
      {
        key: 'portfolio.col.performance',
        cell: (m) => formatEuroSigned(performanceOf(m.performance, f).totalCents),
      },
      {
        key: 'portfolio.col.yield',
        cell: (m) => {
          const { totalCents, baseCents } = performanceOf(m.performance, f);
          return formatChange(baseCents === 0 ? null : totalCents / baseCents);
        },
      },
    ],
    dividends: [{ key: 'portfolio.col.dividends', cell: (m) => formatEuro(m.dividendCents) }],
  };
  const cols = columns[view];
  return {
    columns: cols.map((c) => c.key),
    rows: [...months].reverse().map((m) => ({ month: m.month, cells: cols.map((c) => c.cell(m)) })),
  };
}

const COLORS: Record<PartKey, (p: Palette) => string> = {
  prices: (p) => p.depot,
  sales: (p) => p.fixed,
  dividends: (p) => p.dividend,
};

/** Diagramm der Ansicht: Linien für Depotwert und Invest bzw. Performance, Balken für Performance und Dividenden. */
export function portfolioOption(input: {
  months: PortfolioMonth[];
  all: PortfolioMonth[];
  view: View;
  bars: boolean;
  filters: Filters;
  palette: Palette;
  scale: Scale;
  entering: boolean;
}): EChartsCoreOption {
  const { months, all, view, bars, filters, palette: p, scale, entering } = input;
  const labels = months.map((m) => m.month);
  const line = (id: string, data: number[], color: string) => ({
    id,
    type: 'line' as const,
    symbol: 'none',
    lineStyle: { color, width: 2 },
    data,
  });

  const base = {
    // Nur beim Betreten der Seite wachsen Balken und Linien.
    animation: entering,
    animationDuration: 160,
    animationEasing: 'cubicOut' as const,
    grid: { left: PLOT.left, right: PLOT.right, top: PLOT.top, bottom: PLOT.bottom, containLabel: false },
    xAxis: {
      type: 'category' as const,
      data: labels,
      axisLabel: { color: p.textMuted, formatter: (v: string) => formatMonthShort(v) },
      axisLine: { lineStyle: { color: p.line } },
    },
    yAxis: {
      type: 'value' as const,
      min: scale.min,
      max: scale.max,
      interval: scale.step,
      axisLabel: { color: p.textMuted, formatter: (v: number) => formatEuroWhole(v) },
      splitLine: { lineStyle: { color: p.line } },
    },
  };

  if (view === 'value') {
    return {
      ...base,
      series: [
        line('value', months.map((m) => m.valueCents), p.depot),
        line('invest', months.map((m) => m.investCents), p.compare),
      ],
    };
  }

  if (!(view === 'dividends' || bars)) {
    const series: object[] = [
      line('performance', months.map((m) => performanceOf(m.performance, filters).totalCents), p.depot),
    ];
    if (filters.sales || filters.dividends) {
      series.push(line('prices', months.map((m) => m.performance.gainCents), p.compare));
    }
    return { ...base, series };
  }

  // Balken: je Teil ein Stapel, die Werte stammen aus der vollen Monatsliste.
  const changes = new Map(
    barsOf(all, view === 'dividends' ? 'dividends' : 'performance', filters).map((b) => [
      b.month,
      new Map(b.parts.map((part) => [part.key, part.cents])),
    ]),
  );
  const keys: PartKey[] = view === 'dividends'
    ? ['dividends']
    : ['prices', ...(filters.sales ? ['sales' as const] : []), ...(filters.dividends ? ['dividends' as const] : [])];
  return {
    ...base,
    series: keys.map((key) => ({
      id: key,
      type: 'bar' as const,
      stack: 'portfolio',
      barMaxWidth: 24,
      barWidth: '60%',
      itemStyle: { color: COLORS[key](p) },
      data: labels.map((month) => changes.get(month)?.get(key) ?? null),
    })),
  };
}
