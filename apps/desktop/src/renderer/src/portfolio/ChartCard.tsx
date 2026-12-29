import { useMemo, useState, type ReactNode } from 'react';
import type { PortfolioMonth, PortfolioReport } from '@mosaix/core';
import { getLocale, t, type MessageKey } from '../i18n';
import { monthLabel } from '../deposits/format';
import { Icon } from '../shell/icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Segmented } from '../ui/Segmented';
import { usePalette } from '../reports/chartTheme';
import { formatChange, formatEuro, formatEuroSigned, formatPercent } from '../reports/format';
import { lastTwelve, performanceOf, tableOf, visibleMonths, yearTotals, type Filters, type View } from './chartModel';
import { PortfolioChart } from './PortfolioChart';

type Range = 'year' | 'all';
const VIEWS: View[] = ['value', 'performance', 'dividends'];
const RANGES: Range[] = ['year', 'all'];

export interface ChartCardProps {
  report: PortfolioReport;
  /** Gewählter Monat. */
  month: string;
  view: View;
  onView(view: View): void;
  filters: Filters;
  onFilters(filters: Filters): void;
  onPick(month: string): void;
}

/** Monatsname ohne Jahr in der Sprache der Oberfläche, etwa „März“. */
function monthName(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', { month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, index - 1, 1)));
}

const toneOf = (cents: number | null): string => (cents === null || cents === 0 ? '' : cents > 0 ? 'up' : 'down');

/** Betrag, der zum neuen Wert läuft; `instant` unter dem Zeiger. */
function Amount({ cents, sign = false, instant }: { cents: number; sign?: boolean; instant: boolean }) {
  return <AnimatedNumber value={cents} format={sign ? formatEuroSigned : formatEuro} instant={instant} />;
}

/** Die große Zahl als Wert, damit sie laufen kann. */
function bigCentsOf(view: View, all: PortfolioMonth[], shown: string, f: Filters): number | null {
  const m = all.find((x) => x.month === shown);
  if (!m) return null;
  if (view === 'value') return m.valueCents;
  if (view === 'performance') return performanceOf(m.performance, f).totalCents;
  return yearTotals(all, shown).dividendCents;
}

/** Große Zahl des Kopfes; dieselbe Zahl steht in der Tabelle des Monats. */
function bigOf(view: View, all: PortfolioMonth[], shown: string, f: Filters): string {
  const m = all.find((x) => x.month === shown);
  if (!m) return '–';
  if (view === 'value') return formatEuro(m.valueCents);
  if (view === 'performance') return formatEuroSigned(performanceOf(m.performance, f).totalCents);
  return formatEuro(yearTotals(all, shown).dividendCents);
}

function Stat({ label, value, sub, tone = '' }: { label: string; value: ReactNode; sub?: string; tone?: string }) {
  return (
    <div>
      <span className="lab">{label}</span>
      <b className={`num ${tone}`}>{value}</b>
      {sub && <span className="sub num">{sub}</span>}
    </div>
  );
}

/** Kopf für den Monat unter dem Zeiger oder den gewählten Monat: Zahl, Teile und Kennzahlen. */
function Headline({ view, all, shown, filters, instant }: { view: View; all: PortfolioMonth[]; shown: string; filters: Filters; instant: boolean }) {
  const index = all.findIndex((x) => x.month === shown);
  const m = all[index];
  if (!m) return <div className="pf-head" />;
  const prev = index > 0 ? all[index - 1] : undefined;
  const year = shown.slice(0, 4);
  const without = m.incomplete;
  const withoutText = without === 0 ? null : without === 1 ? t('portfolio.without.one') : t('portfolio.without.many', { n: without });
  const yearly = yearTotals(all, shown);
  const big = bigCentsOf(view, all, shown, filters);
  const euro = (cents: number) => <Amount cents={cents} instant={instant} />;
  const signed = (cents: number) => <Amount cents={cents} sign instant={instant} />;

  let label: string;
  let parts: ReactNode;
  let stats: ReactNode;
  if (view === 'value') {
    const p = m.performance;
    const pct = p.investCents === 0 ? null : p.gainCents / p.investCents;
    label = t('portfolio.head.value', { month: monthLabel(shown) });
    parts = prev ? (
      <>
        <span>{t('portfolio.head.sincePrev', { month: monthName(prev.month) })}</span>
        <span>{t('portfolio.legend.prices')} <b className={toneOf(m.priceChangeCents)}>{m.priceChangeCents === null ? '–' : signed(m.priceChangeCents)}</b></span>
        <span>{t('portfolio.part.flows')} <b className={toneOf(m.flowCents)}>{signed(m.flowCents)}</b></span>
      </>
    ) : (
      <span>{t('portfolio.head.start')}</span>
    );
    stats = (
      <>
        <Stat
          label={t('portfolio.head.gain')}
          value={signed(p.gainCents)}
          tone={toneOf(p.gainCents)}
          sub={[formatChange(pct), withoutText].filter(Boolean).join(' · ')}
        />
        <Stat label={t('portfolio.head.dividendsYear', { year })} value={euro(yearly.dividendCents)} />
        <Stat label={t('portfolio.head.realisedYear', { year })} value={signed(yearly.realisedCents)} tone={toneOf(yearly.realisedCents)} />
      </>
    );
  } else if (view === 'performance') {
    const total = performanceOf(m.performance, filters);
    const base = total.baseCents;
    label = t('portfolio.head.performance', { month: monthLabel(shown) });
    parts = (
      <>
        <span>{t('portfolio.legend.prices')} <b className={toneOf(m.performance.gainCents)}>{signed(m.performance.gainCents)}</b></span>
        {filters.sales && <span>{t('portfolio.legend.sales')} <b className={toneOf(m.performance.realisedCents)}>{signed(m.performance.realisedCents)}</b></span>}
        {filters.dividends && <span>{t('portfolio.legend.dividends')} <b className={toneOf(m.performance.dividendCents)}>{signed(m.performance.dividendCents)}</b></span>}
      </>
    );
    const prevTotal = prev ? performanceOf(prev.performance, filters).totalCents : null;
    stats = (
      <>
        <Stat
          label={t(filters.sales ? 'portfolio.head.yieldAll' : 'portfolio.head.yieldInvest')}
          value={formatChange(base === 0 ? null : total.totalCents / base)}
          sub={withoutText ?? undefined}
        />
        {prev && prevTotal !== null && (
          <Stat
            label={t('portfolio.head.sincePrev', { month: monthName(prev.month) })}
            value={signed(total.totalCents - prevTotal)}
            tone={toneOf(total.totalCents - prevTotal)}
          />
        )}
      </>
    );
  } else {
    label = t('portfolio.head.dividends', { year, month: monthName(shown) });
    const l12 = lastTwelve(all, shown);
    const since = all.slice(0, index + 1).reduce((sum, x) => sum + x.dividendCents, 0);
    parts = (
      <>
        <span data-testid="portfolio-head-month">{t('portfolio.head.inMonth', { month: monthName(shown) })} <b>{euro(m.dividendCents)}</b></span>
        <span>{t('portfolio.head.afterTax')}</span>
      </>
    );
    stats = (
      <>
        <Stat
          label={t('portfolio.head.last12')}
          value={euro(l12)}
          sub={m.valueCents > 0 ? t('portfolio.head.share', { pct: formatPercent(l12 / m.valueCents) }) : undefined}
        />
        <Stat label={t('portfolio.head.since', { month: monthLabel(all[0]!.month) })} value={euro(since)} />
      </>
    );
  }

  return (
    <>
      <div>
        <span className="lab">{label}</span>
        <div className="big num" data-testid="portfolio-head-value">{big === null ? '–' : <Amount cents={big} sign={view === 'performance'} instant={instant} />}</div>
        <div className="parts num">{parts}</div>
      </div>
      <div className="stats">{stats}</div>
    </>
  );
}

/** Diagrammkarte der Seite: Kopf, Ansichten, Diagramm oder Tabelle und die Hinweise darunter. */
export function ChartCard({ report, month, view, onView, filters, onFilters, onPick }: ChartCardProps): ReactNode {
  const palette = usePalette();
  const all = report.months;
  const [range, setRange] = useState<Range>('all');
  const [table, setTable] = useState(false);
  const [bars, setBars] = useState(false);
  const [hot, setHot] = useState<string | null>(null);

  // Liegt der gewählte Monat außerhalb von „1 Jahr“, schaltet der Zeitraum auf „Alles“.
  // Der Vergleich mit dem Monat davor hält die Wahl des Zeitraums danach frei.
  const [seen, setSeen] = useState(month);
  if (seen !== month) {
    setSeen(month);
    const inYear = visibleMonths(all, 'year').some((m) => m.month === month);
    if (!inYear && all.some((m) => m.month === month)) setRange('all');
  }

  const months = useMemo(() => visibleMonths(all, range), [all, range]);
  const shown = hot ?? month;
  const selected = all.find((m) => m.month === month);
  const without = selected ? selected.incomplete : 0;
  const first = all[0]?.month;

  // Hinweise zum gewählten Monat, nicht zum Monat unter dem Zeiger.
  const notes: string[] = [];
  if (view === 'dividends') {
    notes.push(t('portfolio.note.dividends'));
  } else {
    if (view === 'value') notes.push(t('portfolio.note.value'));
    if (view === 'performance') {
      notes.push(bars ? t('portfolio.note.bars') : t('portfolio.note.line'));
      if (filters.sales && filters.dividends) notes.push(t('portfolio.note.counted.both', { month: monthLabel(first ?? month) }));
      else if (filters.sales) notes.push(t('portfolio.note.counted.sales', { month: monthLabel(first ?? month) }));
      else if (filters.dividends) notes.push(t('portfolio.note.counted.dividends', { month: monthLabel(first ?? month) }));
      if (filters.sales) notes.push(t('portfolio.note.sales'));
    }
    if (without > 0) {
      notes.push(without === 1 ? t('portfolio.note.without.one') : t('portfolio.note.without.many', { n: without }));
    }
  }

  const legend: { color: string; key: MessageKey }[] = [];
  if (view === 'value') {
    legend.push({ color: palette.depot, key: 'portfolio.legend.value' }, { color: palette.compare, key: 'portfolio.legend.invest' });
  } else if (view === 'performance' && !bars && (filters.sales || filters.dividends)) {
    legend.push({ color: palette.depot, key: 'portfolio.legend.performance' }, { color: palette.compare, key: 'portfolio.legend.priceOnly' });
  } else if (view === 'performance' && bars && (filters.sales || filters.dividends)) {
    legend.push({ color: palette.depot, key: 'portfolio.legend.prices' });
    if (filters.sales) legend.push({ color: palette.fixed, key: 'portfolio.legend.sales' });
    if (filters.dividends) legend.push({ color: palette.dividend, key: 'portfolio.legend.dividends' });
  }

  const tableOut = useMemo(() => tableOf(months, view, filters), [months, view, filters]);
  const toggleFilter = (key: keyof Filters) => onFilters({ ...filters, [key]: !filters[key] });

  return (
    <section className="card chart-card pf-card">
      <div className="top" aria-live="polite">
        <Headline key={view} view={view} all={all} shown={shown} filters={filters} instant={hot !== null} />
      </div>
      <div className="ctl">
        <Segmented<View>
          label={t('portfolio.view')}
          value={view}
          choices={VIEWS.map((v) => ({ value: v, label: t(`portfolio.view.${v}`) }))}
          onChange={onView}
        />
        <span className="grow" />
        <button type="button" className="btn dep-ghost" aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? t('deposits.asChart') : t('deposits.asTable')}
        </button>
        <Segmented<Range>
          label={t('portfolio.range')}
          value={range}
          choices={RANGES.map((r) => ({ value: r, label: t(`portfolio.range.${r}`) }))}
          onChange={setRange}
        />
      </div>

      {view === 'performance' && (
        <div className="ctl sub2">
          <div className="pf-filters" role="group" aria-label={t('portfolio.filter')}>
            <span className="lab">{t('portfolio.filter')}</span>
            <button type="button" className="chip" aria-pressed={filters.sales} onClick={() => toggleFilter('sales')}>
              {filters.sales && <Icon name="check" />}{t('portfolio.filter.sales')}
            </button>
            <button type="button" className="chip" aria-pressed={filters.dividends} onClick={() => toggleFilter('dividends')}>
              {filters.dividends && <Icon name="check" />}{t('portfolio.filter.dividends')}
            </button>
          </div>
          {legend.length > 0 && (
            <div className="legend">
              {legend.map((item) => (
                <span key={item.key}><span className="swatch" style={{ background: item.color }} />{t(item.key)}</span>
              ))}
            </div>
          )}
          <span className="grow" />
          {!table && (
            <Segmented<'line' | 'bars'>
              label={t('portfolio.chartKind')}
              value={bars ? 'bars' : 'line'}
              choices={[{ value: 'line', label: t('portfolio.chartKind.line') }, { value: 'bars', label: t('portfolio.chartKind.bars') }]}
              onChange={(k) => setBars(k === 'bars')}
            />
          )}
        </div>
      )}
      {view !== 'performance' && legend.length > 0 && (
        <div className="ctl sub2">
          <div className="legend">
            {legend.map((item) => (
              <span key={item.key}><span className="swatch" style={{ background: item.color }} />{t(item.key)}</span>
            ))}
          </div>
        </div>
      )}

      {table ? (
        <div className="wl-table-wrap pf-table-wrap">
          <table className="wl-table num pf-table">
            <thead>
              <tr>
                <th>{t('portfolio.col.month')}</th>
                {tableOut.columns.map((key) => <th key={key}>{t(key)}</th>)}
              </tr>
            </thead>
            <tbody>
              {tableOut.rows.map((row) => (
                <tr key={row.month} className={row.month === month ? 'pf-sel' : undefined}>
                  <td>{monthLabel(row.month)}</td>
                  {row.cells.map((cell, i) => <td key={i}>{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <PortfolioChart
          all={all}
          months={months}
          view={view}
          bars={bars}
          filters={filters}
          selected={month}
          label={`${monthLabel(month)}, ${bigOf(view, all, month, filters)}`}
          onHot={setHot}
          onPick={onPick}
        />
      )}
      <p className="pf-note">{notes.join(' ') || '\u00a0'}</p>
    </section>
  );
}
