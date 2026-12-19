import type { EChartsCoreOption } from 'echarts/core';
import type { CategoryNode, TrendPoint } from '@mosaix/core';
import { lastMonths } from '@mosaix/core/months';
import { t } from '../i18n';
import type { Palette } from './chartTheme';
import { formatEuro, formatPercent } from './format';

export type TrendPreset = '12' | '24' | 'year';

/** Zeitraum der Verlaufsseite: die letzten 12 oder 24 Monate bis `month`, oder das Kalenderjahr von `month`. */
export function trendRange(preset: TrendPreset, month: string): { from: string; to: string } {
  if (preset === 'year') {
    const year = month.slice(0, 4);
    return { from: `${year}-01`, to: `${year}-12` };
  }
  const months = lastMonths(month, Number(preset));
  return { from: months[0] ?? month, to: months[months.length - 1] ?? month };
}

interface TooltipParam {
  seriesName: string;
  value: unknown;
}

const formatValue = (name: string, value: unknown, rate: string): string => {
  if (value === null || value === undefined) return '–';
  return name === rate ? formatPercent(Number(value)) : formatEuro(Number(value));
};

/**
 * Zwei Diagramme des Verlaufs in Cent: `cash` (Einnahmen, Ausgaben als Balken, Saldo als Linie)
 * und `savings` (kumulierte Ersparnis, optional Sparquote auf der rechten Achse).
 */
export function flowAndRateOptions(
  points: TrendPoint[],
  p: Palette,
  opts: { showRate: boolean },
): { cash: EChartsCoreOption; savings: EChartsCoreOption } {
  const months = points.map((x) => x.month);
  const axisLabels = {
    type: 'category' as const,
    data: months,
    axisLabel: { color: p.textMuted },
    axisLine: { lineStyle: { color: p.line } },
  };
  const valueAxis = (formatter: (v: number) => string) => ({
    type: 'value' as const,
    axisLabel: { color: p.textMuted, formatter },
    splitLine: { lineStyle: { color: p.line } },
  });
  const tooltip = (rate: string) => ({
    trigger: 'axis' as const,
    formatter: (params: TooltipParam | TooltipParam[]) =>
      (Array.isArray(params) ? params : [params])
        .map((x) => `${x.seriesName}: ${formatValue(x.seriesName, x.value, rate)}`)
        .join('<br/>'),
  });
  const grid = { left: 8, right: 8, top: 16, bottom: 24, containLabel: true };
  const incomeName = t('reports.series.income');
  const expenseName = t('reports.series.expense');
  const balanceName = t('trend.series.balance');
  const cumulativeName = t('trend.series.cumulative');
  const rateName = t('trend.series.rate');

  const cash: EChartsCoreOption = {
    animation: false,
    color: [p.income, p.expense, p.accent],
    grid,
    tooltip: tooltip(rateName),
    xAxis: axisLabels,
    yAxis: valueAxis((v) => formatEuro(v)),
    series: [
      { name: incomeName, type: 'bar', data: points.map((x) => x.incomeCents) },
      { name: expenseName, type: 'bar', data: points.map((x) => x.expenseCents) },
      { name: balanceName, type: 'line', data: points.map((x) => x.savedCents), connectNulls: false },
    ],
  };

  const rateSeries = opts.showRate
    ? [{
        name: rateName,
        type: 'line' as const,
        yAxisIndex: 1,
        data: points.map((x) => x.savingsRate),
        connectNulls: false,
      }]
    : [];

  const savings: EChartsCoreOption = {
    animation: false,
    color: [p.accent, p.warn],
    grid,
    tooltip: tooltip(rateName),
    xAxis: axisLabels,
    yAxis: opts.showRate
      ? [valueAxis((v) => formatEuro(v)), { ...valueAxis((v) => formatPercent(v)), splitLine: { show: false } }]
      : valueAxis((v) => formatEuro(v)),
    series: [
      {
        name: cumulativeName,
        type: 'line',
        data: points.map((x) => x.cumulativeSavedCents),
        connectNulls: false,
        areaStyle: { color: p.accent, opacity: 0.12 },
        lineStyle: { width: 2.5 },
      },
      ...rateSeries,
    ],
  };

  return { cash, savings };
}

export interface CategoryOption {
  value: number | null;
  label: string;
  depth: 0 | 1;
}

/** Optionen des Kategorie-Filters: „Alle Kategorien“ zuerst, Unterkategorien eingerückt (depth 1). */
export function categoryOptions(tree: CategoryNode[]): CategoryOption[] {
  const options: CategoryOption[] = [{ value: null, label: t('trend.allCategories'), depth: 0 }];
  for (const node of tree) {
    options.push({ value: node.id, label: node.name, depth: 0 });
    for (const child of node.children) {
      options.push({ value: child.id, label: child.name, depth: 1 });
    }
  }
  return options;
}
