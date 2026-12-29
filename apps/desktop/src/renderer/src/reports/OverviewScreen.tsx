import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { BreakdownGroup, CategoryNode, OverviewReport } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { categoryColorVar } from '../ui/categoryColors';
import { Chart, type ChartClick } from './Chart';
import { usePalette } from './chartTheme';
import { formatChange, formatEuro, formatMonthShort, formatPercent } from './format';
import { useCategoryTree } from './useCategoryTree';
import { useReport } from './useReport';
import { WealthCard } from './WealthCard';
import { breakdownRows, monthBarsOption, overviewKpis, type BreakdownRow, type OverviewKpis } from './overviewModel';

const CHART_HEIGHT = 260;

function changeClass(kind: 'income' | 'expense', change: number | null): string {
  if (change === null || change <= 0) return 'change';
  return kind === 'income' ? 'change income' : 'change warn';
}

function Change({ value }: { value: number | null }) {
  return value === null ? <>{formatChange(null)}</> : <AnimatedNumber value={value} round={false} format={formatChange} />;
}

function KpiCards({ kpis, previousMonth, balanceTile }: { kpis: OverviewKpis; previousMonth: string; balanceTile: ReactNode }) {
  const vs = t('overview.vsPrevious', { month: previousMonth });
  return (
    <div className="kpi-row">
      <div className="kpi">
        <div className="label">{t('overview.income')}</div>
        <div className="value income"><AnimatedNumber value={kpis.income.cents} format={formatEuro} /></div>
        <div className={changeClass('income', kpis.income.change)}>
          <span><Change value={kpis.income.change} /></span> <span>{vs}</span>
        </div>
      </div>
      <div className="kpi">
        <div className="label">{t('overview.expense')}</div>
        <div className="value expense"><AnimatedNumber value={kpis.expense.cents} format={formatEuro} /></div>
        <div className={changeClass('expense', kpis.expense.change)}>
          <span><Change value={kpis.expense.change} /></span> <span>{vs}</span>
        </div>
        {kpis.averageExpenseCents !== null && (
          <div className="change">
            <AnimatedNumber value={kpis.averageExpenseCents} format={(cents) => t('overview.average', { amount: formatEuro(cents) })} />
          </div>
        )}
      </div>
      <div className="kpi">
        <div className="label">{t('overview.saved')}</div>
        <div className="value"><AnimatedNumber value={kpis.saved.cents} format={formatEuro} /></div>
        <div className="change">
          <span>
            {kpis.savingsRate === null
              ? t('overview.rate', { rate: '–' })
              : <AnimatedNumber value={kpis.savingsRate} round={false} format={(rate) => t('overview.rate', { rate: formatPercent(rate) })} />}
          </span>
          {' · '}
          <span><Change value={kpis.saved.change} /></span> <span>{vs}</span>
        </div>
      </div>
      {balanceTile}
    </div>
  );
}

/** Kachel zur Kontostand-Kontrolle: Differenz, solange vollständig; sonst der Fortschritt der Erfassung. */
function BalanceTile({ balance, onOpen }: { balance: NonNullable<OverviewReport['balance']>; onOpen(): void }) {
  const value = balance.diffCents !== null
    ? formatEuro(balance.diffCents)
    : t('balances.recorded', { n: balance.recorded, m: balance.expected });
  return (
    <button type="button" className="kpi kpi-action" onClick={onOpen}>
      <div className="label">{t('overview.balanceDiff')}</div>
      <div className="value">{value}</div>
    </button>
  );
}

/** Name einer Zeile aus dem Bericht; `categoryId === null` ist „Ohne Kategorie“. */
function rowName(row: BreakdownRow, groups: BreakdownGroup[]): string {
  if (row.categoryId === null) return t('reports.uncategorized');
  if (row.childOf === undefined) return groups.find((g) => g.categoryId === row.categoryId)?.name ?? '';
  const group = groups.find((g) => g.categoryId === row.childOf);
  return group?.children.find((c) => c.categoryId === row.categoryId)?.name ?? '';
}

interface Block { group: BreakdownRow; children: BreakdownRow[] }

function toBlocks(rows: BreakdownRow[]): Block[] {
  const blocks: Block[] = [];
  for (const row of rows) {
    if (row.childOf === undefined) blocks.push({ group: row, children: [] });
    else blocks[blocks.length - 1]?.children.push(row);
  }
  return blocks;
}

/** Balkenfarbe einer Hauptkategorie wie im übrigen Programm; ohne Kategorie gedämpft. */
const barColor = (categoryId: number | null, tree: CategoryNode[]): string => {
  const variable = categoryColorVar(categoryId, tree);
  return variable === null ? 'var(--text-2)' : `var(${variable})`;
};

function Breakdown({ report, tree, expanded, onToggle }: {
  report: OverviewReport;
  tree: CategoryNode[];
  expanded: ReadonlySet<number | null>;
  onToggle(categoryId: number | null): void;
}) {
  // Alle Gruppen aufgeklappt, damit die Kinder immer gemountet sind und das Zuklappen animiert werden kann.
  const everyGroup: ReadonlySet<number | null> = new Set(report.breakdown.map((g) => g.categoryId));
  const blocks = toBlocks(breakdownRows(report.breakdown, everyGroup));
  const largest = Math.max(0, ...report.breakdown.map((g) => g.cents));
  // Jede Zeile ist ein eigenes Raster: eine gemeinsame Betragsbreite hält alle Leisten gleich lang.
  const amountWidth = Math.max(0, ...report.breakdown.map((g) => formatEuro(g.cents).length));
  const amountRow = (row: BreakdownRow) => (
    <>
      <span className="amount"><AnimatedNumber value={row.cents} format={formatEuro} /></span>
      <span className="share"><AnimatedNumber value={row.share} round={false} format={formatPercent} /></span>
    </>
  );

  return (
    <ul
      className="breakdown"
      aria-label={t('overview.breakdown')}
      style={{ '--amount-width': `${amountWidth}ch` } as CSSProperties}
    >
      {blocks.map(({ group, children }) => {
        const open = group.expandable && expanded.has(group.categoryId);
        return (
        <li key={group.key}>
          <div className="crumb-row with-bar">
            {group.expandable ? (
              <button
                type="button"
                className="crumb"
                aria-expanded={open}
                onClick={() => onToggle(group.categoryId)}
              >
                {rowName(group, report.breakdown)}
              </button>
            ) : (
              <span className="crumb-name">{rowName(group, report.breakdown)}</span>
            )}
            <div className="crumb-bar" aria-hidden="true">
              <i
                style={{
                  background: barColor(group.categoryId, tree),
                  transform: `scaleX(${largest > 0 ? group.cents / largest : 0})`,
                }}
              />
            </div>
            {amountRow(group)}
          </div>
          {group.expandable && (
            <div className={open ? 'collapse open' : 'collapse'} aria-hidden={!open}>
              <ul>
                {children.map((child) => (
                  <li key={child.key} className="crumb-child">
                    <div className="crumb-row">
                      <span className="crumb-name">{rowName(child, report.breakdown)}</span>
                      {amountRow(child)}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </li>
        );
      })}
    </ul>
  );
}

export function OverviewScreen({ api, ledger, month, setMonth, onOpenBalances, onOpenWealth }: {
  api: ReportsApi;
  ledger: LedgerApi;
  month: string;
  setMonth(month: string): void;
  onOpenBalances(): void;
  onOpenWealth(): void;
}) {
  const locale = useLocale();
  const palette = usePalette();
  const tree = useCategoryTree(ledger);
  const [expanded, setExpanded] = useState<ReadonlySet<number | null>>(() => new Set());
  const { data: report, error } = useReport(() => api.overview(month), [api, month]);
  // Die Karte lädt eigenständig: fällt sie aus, bleiben die übrigen Kennzahlen stehen.
  const { data: wealth, error: wealthError } = useReport(() => api.wealth({ from: month, to: month }), [api, month]);

  const option = useMemo(
    // Der Bericht trägt seinen Monat: solange der neue lädt, bleiben Balken und Label beim alten Monat.
    () => (report ? monthBarsOption(report.months, report.month, palette) : null),
    // locale: the series names and tooltips are translated when the option is built.
    [report, palette, locale],
  );

  if (error) return <p className="hint" role="alert">{error}</p>;
  if (!report || !option) return null;

  const hasBookings = report.current.incomeCents !== 0 || report.current.expenseCents !== 0 || report.current.investedCents !== 0;
  const kpis = overviewKpis(report);
  const previousMonth = formatMonthShort(previousMonthKey(report.month));

  const onChartClick = (p: ChartClick) => {
    const target = report.months[p.dataIndex];
    if (target) setMonth(target.month);
  };

  const toggle = (categoryId: number | null) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  };

  // Die Kachel hängt am Bericht, nicht an Buchungen: auch in einem Monat ohne Buchungen zeigt sie den Stand.
  const balanceTile = report.balance && <BalanceTile balance={report.balance} onOpen={onOpenBalances} />;
  const wealthCard = wealthError
    ? <p className="hint" role="alert">{wealthError}</p>
    : wealth && <WealthCard report={wealth} onOpen={onOpenWealth} />;
  return (
    <div className="reports">
      {hasBookings ? (
        <KpiCards kpis={kpis} previousMonth={previousMonth} balanceTile={balanceTile} />
      ) : (
        <>
          <p className="empty">{t('overview.empty')}</p>
          {balanceTile && <div className="kpi-row">{balanceTile}</div>}
        </>
      )}
      {wealthCard}
      <div className="reports-grid">
        <section className="card">
          <h2>{t('overview.chart')}</h2>
          <Chart option={option} ariaLabel={t('overview.chart')} height={CHART_HEIGHT} onClick={onChartClick} />
          <div className="legend">
            <span><span className="swatch" style={{ background: palette.income }} />{t('overview.income')}</span>
            <span><span className="swatch" style={{ background: palette.expense }} />{t('overview.expense')}</span>
          </div>
        </section>
        <section className="card">
          <h2>{t('overview.breakdown')}</h2>
          <Breakdown report={report} tree={tree} expanded={expanded} onToggle={toggle} />
        </section>
      </div>
    </div>
  );
}

/** "2026-06" → "2026-05", über UTC gerechnet, damit keine Zeitzone hineinspielt. */
function previousMonthKey(month: string): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(year, mon - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}
