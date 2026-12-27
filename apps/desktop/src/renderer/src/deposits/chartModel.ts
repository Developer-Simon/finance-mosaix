import type { EChartsCoreOption } from 'echarts/core';
import type { DepositReport } from '@mosaix/core';
import { getLocale, t } from '../i18n';
import type { Palette } from '../reports/chartTheme';
import { formatEuro } from '../reports/format';

export type ChartKind = 'stands' | 'interest';

export interface TableRow {
  month: string;
  savingsCents: number;
  depositCents: number;
  /** Summe bei `stands`, erwarteter Betrag bei `interest`. */
  lastCents: number;
}

/** Schraffur für erwartete Beträge, die noch nicht eingegangen sind. */
const HATCH = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 };

/** Monat als Achsenbeschriftung, z. B. „Dez. 26“ oder „Dec 26“. */
function monthLabel(month: string): string {
  const [year, mon] = month.split('-');
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-US';
  const date = new Date(Number(year), Number(mon) - 1, 1);
  return new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit' }).format(date);
}

/** Achse mit dem Monat des Berichts in Fettschrift. */
function categoryAxis(months: string[], current: string, p: Palette) {
  return {
    type: 'category' as const,
    data: months,
    axisLabel: {
      color: p.textMuted,
      rich: { current: { fontWeight: 'bold' as const, color: p.text } },
      formatter: (value: string) => (value === current ? `{current|${monthLabel(value)}}` : monthLabel(value)),
    },
    axisLine: { lineStyle: { color: p.line } },
  };
}

/** Tooltip mit allen Reihen des Monats, Beträge in Euro. */
function tooltip() {
  return {
    trigger: 'axis' as const,
    formatter: (params: unknown) =>
      (Array.isArray(params) ? params : [params])
        .map((x) => {
          const item = x as { seriesName: string; value: number };
          return `${item.seriesName}: ${formatEuro(item.value)}`;
        })
        .join('<br/>'),
  };
}

/** Diagramm des Festgeld-Berichts in Cent: Stände (zwei gestapelte Reihen) oder Zinsen des Jahres (drei Reihen). */
export function chartOption(report: DepositReport, kind: ChartKind, p: Palette): EChartsCoreOption {
  const grid = { left: 8, right: 8, top: 16, bottom: 24, containLabel: true };
  const valueAxis = {
    type: 'value' as const,
    axisLabel: { color: p.textMuted, formatter: (v: number) => formatEuro(v) },
    splitLine: { lineStyle: { color: p.line } },
  };
  const savingsName = t('deposits.savings');
  const fixedName = t('deposits.fixed');

  if (kind === 'stands') {
    return {
      animation: false,
      color: [p.liquid, p.fixed],
      grid,
      tooltip: tooltip(),
      xAxis: categoryAxis(report.stands.map((x) => x.month), report.month, p),
      yAxis: valueAxis,
      series: [
        { name: savingsName, type: 'bar', stack: 'stand', data: report.stands.map((x) => x.savingsCents), itemStyle: { color: p.liquid } },
        { name: fixedName, type: 'bar', stack: 'stand', data: report.stands.map((x) => x.depositCents), itemStyle: { color: p.fixed } },
      ],
    };
  }

  return {
    animation: false,
    color: [p.liquid, p.fixed, p.fixed],
    grid,
    tooltip: tooltip(),
    xAxis: categoryAxis(report.interest.map((x) => x.month), report.month, p),
    yAxis: valueAxis,
    series: [
      { name: savingsName, type: 'bar', stack: 'interest', data: report.interest.map((x) => x.savingsCents), itemStyle: { color: p.liquid } },
      { name: fixedName, type: 'bar', stack: 'interest', data: report.interest.map((x) => x.depositCents), itemStyle: { color: p.fixed } },
      {
        name: t('deposits.expected'),
        type: 'bar',
        stack: 'interest',
        data: report.interest.map((x) => x.expectedCents),
        itemStyle: { color: p.fixed, decal: HATCH },
      },
    ],
  };
}

/** Zeilen der Tabelle zum Diagramm: `stands` alle 12 Monate, `interest` nur Monate mit einem Betrag. */
export function tableRows(report: DepositReport, kind: ChartKind): TableRow[] {
  if (kind === 'stands') {
    return report.stands.map((x) => ({
      month: x.month,
      savingsCents: x.savingsCents,
      depositCents: x.depositCents,
      lastCents: x.savingsCents + x.depositCents,
    }));
  }
  return report.interest
    .filter((x) => x.savingsCents !== 0 || x.depositCents !== 0 || x.expectedCents !== 0)
    .map((x) => ({
      month: x.month,
      savingsCents: x.savingsCents,
      depositCents: x.depositCents,
      lastCents: x.expectedCents,
    }));
}
