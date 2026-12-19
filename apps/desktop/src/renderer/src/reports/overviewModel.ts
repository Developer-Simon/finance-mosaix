import type { EChartsCoreOption } from 'echarts/core';
import type { BreakdownGroup, MonthTotals, OverviewReport, Totals } from '@mosaix/core';
import { changePercent, savedCents, savingsRate } from '@mosaix/core/metrics';
import { t } from '../i18n';
import type { Palette } from './chartTheme';
import { formatEuro, formatMonthShort } from './format';

export interface Kpi {
  cents: number;
  change: number | null;
}

export interface OverviewKpis {
  income: Kpi;
  expense: Kpi;
  saved: Kpi;
  savingsRate: number | null;
  averageExpenseCents: number | null;
}

const INACTIVE_OPACITY = 0.55;

/** Kennzahlen der Übersicht; Veränderungen gegenüber dem Vormonat. */
export function overviewKpis(r: OverviewReport): OverviewKpis {
  const { current, previous } = r;
  return {
    income: { cents: current.incomeCents, change: changePercent(current.incomeCents, previous.incomeCents) },
    expense: { cents: current.expenseCents, change: changePercent(current.expenseCents, previous.expenseCents) },
    saved: {
      cents: savedCents(current),
      change: changePercent(savedCents(current), savedCents(previous)),
    },
    savingsRate: savingsRate(current),
    averageExpenseCents: averageExpense(r.months),
  };
}

/** Mittel der Ausgaben über Monate mit mindestens einer Buchung; `null` ohne solche Monate. */
function averageExpense(months: MonthTotals[]): number | null {
  const active = months.filter((m) => hasBookings(m));
  if (active.length === 0) return null;
  const sum = active.reduce((acc, m) => acc + m.expenseCents, 0);
  return Math.round(sum / active.length);
}

function hasBookings(totals: Totals): boolean {
  return totals.incomeCents !== 0 || totals.expenseCents !== 0 || totals.investedCents !== 0;
}

interface TooltipParam {
  seriesName: string;
  value: unknown;
}

/** Zwei Balkenreihen (Einnahmen, Ausgaben) in Cent; der ausgewählte Monat ist voll deckend. */
export function monthBarsOption(months: MonthTotals[], selected: string, p: Palette): EChartsCoreOption {
  const bars = (name: string, color: string, pick: (m: MonthTotals) => number) => ({
    name,
    type: 'bar' as const,
    itemStyle: { color },
    data: months.map((m) => ({
      value: pick(m),
      itemStyle: { opacity: m.month === selected ? 1 : INACTIVE_OPACITY },
    })),
  });

  return {
    animation: false,
    color: [p.income, p.expense],
    grid: { left: 8, right: 8, top: 16, bottom: 24, containLabel: true },
    tooltip: {
      trigger: 'axis',
      formatter: (params: TooltipParam | TooltipParam[]) =>
        (Array.isArray(params) ? params : [params])
          .map((x) => `${x.seriesName}: ${formatEuro(Number(x.value))}`)
          .join('<br/>'),
    },
    xAxis: {
      type: 'category',
      data: months.map((m) => formatMonthShort(m.month)),
      axisLabel: { color: p.textMuted },
      axisLine: { lineStyle: { color: p.line } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: p.textMuted, formatter: (v: number) => formatEuro(v) },
      splitLine: { lineStyle: { color: p.line } },
    },
    series: [
      bars(t('reports.series.income'), p.income, (m) => m.incomeCents),
      bars(t('reports.series.expense'), p.expense, (m) => m.expenseCents),
    ],
  };
}

export interface BreakdownRow {
  key: string;
  categoryId: number | null;
  /** undefined bei Hauptgruppen, sonst die categoryId der Gruppe. */
  childOf: number | null | undefined;
  cents: number;
  share: number;
  expandable: boolean;
  expanded: boolean;
}

/**
 * Zeilen der Kategorienliste: nur Beträge > 0, Anteil an der Summe der Gruppen.
 * Kinder erscheinen nur, wenn ihre Gruppe in `expanded` liegt.
 */
export function breakdownRows(groups: BreakdownGroup[], expanded: ReadonlySet<number | null>): BreakdownRow[] {
  const visible = groups.filter((g) => g.cents > 0);
  const total = visible.reduce((sum, g) => sum + g.cents, 0);
  const share = (cents: number) => (total > 0 ? cents / total : 0);
  const rows: BreakdownRow[] = [];

  for (const group of visible) {
    const children = group.children.filter((c) => c.cents > 0);
    const expandable = children.length > 0;
    const open = expandable && expanded.has(group.categoryId);
    const parentId = group.categoryId ?? 'none';

    rows.push({
      key: `group:${parentId}`,
      categoryId: group.categoryId,
      childOf: undefined,
      cents: group.cents,
      share: share(group.cents),
      expandable,
      expanded: open,
    });

    if (!open) continue;
    for (const child of children) {
      rows.push({
        key: `child:${parentId}:${child.categoryId ?? 'none'}`,
        categoryId: child.categoryId,
        childOf: group.categoryId,
        cents: child.cents,
        share: share(child.cents),
        expandable: false,
        expanded: false,
      });
    }
  }

  return rows;
}
