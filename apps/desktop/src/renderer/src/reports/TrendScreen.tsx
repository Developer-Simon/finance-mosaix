import { useMemo, useState } from 'react';
import type { Account, TrendReport, WealthReport } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Segmented } from '../ui/Segmented';
import { SelectMenu } from '../ui/SelectMenu';
import { Chart } from './Chart';
import { usePalette } from './chartTheme';
import { formatEuro } from './format';
import { useReport } from './useReport';
import { WealthChart, WealthKindSwitch, WealthLegend } from './WealthChart';
import { categoryOptions, flowAndRateOptions, trendRange, type TrendPreset } from './trendModel';
import { fillRange, layersOf, type WealthKind } from './wealthModel';
import { currentMonth } from '../ledger/shortcuts';

const CHART_HEIGHT = 260;
const PRESETS: TrendPreset[] = ['12', '24', 'year'];

function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="legend">
      {items.map((item) => (
        <span key={item.label}><span className="swatch" style={{ background: item.color }} />{item.label}</span>
      ))}
    </div>
  );
}

/** Kennzahlen des Zeitraums als Text, damit die Diagramme nicht die einzige Quelle der Zahlen sind. */
function Totals({ report }: { report: TrendReport }) {
  const income = report.points.reduce((sum, p) => sum + p.incomeCents, 0);
  const expense = report.points.reduce((sum, p) => sum + p.expenseCents, 0);
  const cumulative = report.points[report.points.length - 1]?.cumulativeSavedCents ?? 0;
  return (
    <div className="kpi-row">
      <div className="kpi">
        <div className="label">{t('trend.total.income')}</div>
        <div className="value income"><AnimatedNumber value={income} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.total.expense')}</div>
        <div className="value expense"><AnimatedNumber value={expense} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.series.balance')}</div>
        <div className="value"><AnimatedNumber value={income - expense} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.series.cumulative')}</div>
        <div className="value"><AnimatedNumber value={cumulative} format={formatEuro} /></div>
      </div>
    </div>
  );
}

export function TrendScreen({ api, ledger, month, setMonth, kind, onKind }: {
  api: ReportsApi;
  ledger: LedgerApi;
  month: string;
  setMonth(month: string): void;
  kind: WealthKind;
  onKind(kind: WealthKind): void;
}) {
  const locale = useLocale();
  const palette = usePalette();
  const [preset, setPreset] = useState<TrendPreset>('12');
  const [accountId, setAccountId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // Ein im Diagramm gewählter Monat lässt den Zeitraum stehen; die Kopfzeile verschiebt ihn wie bisher.
  const [pin, setPin] = useState<{ month: string; end: string } | null>(null);
  const end = pin !== null && pin.month === month ? pin.end : month;
  const { from, to } = useMemo(() => trendRange(preset, end), [preset, end]);
  const pick = (picked: string) => {
    setPin({ month: picked, end });
    setMonth(picked);
  };

  const accounts = useReport(() => ledger.accounts(), [ledger]);
  const categories = useReport(() => ledger.categories(), [ledger]);
  const { data: report, error } = useReport(
    () => api.trend({
      from,
      to,
      ...(accountId !== null ? { accountId } : {}),
      ...(categoryId !== null ? { categoryId } : {}),
    }),
    [api, from, to, accountId, categoryId],
  );

  // Das Vermögen kennt keine Konto- und Kategoriefilter (Festgeld gehört zu keinem); mit Filter wird nichts angefragt.
  const filtered = accountId !== null || categoryId !== null;
  const wealth = useReport<WealthReport | null>(
    () => (filtered ? Promise.resolve(null) : api.wealth({ from, to })),
    [api, from, to, filtered],
  );
  const today = currentMonth();
  const known = wealth.data?.points ?? [];
  // Ohne jeden Stand entfällt das Diagramm, sonst zeigt es jeden Monat des Zeitraums.
  const wealthPoints = wealth.data?.recorded ? fillRange(known, from, to, today) : [];

  const showRate = categoryId === null;
  const charts = useMemo(
    () => (report ? flowAndRateOptions(report.points, palette, { showRate }) : null),
    // locale: the series names and tooltips are translated when the options are built.
    [report, palette, showRate, locale],
  );

  if (error) return <p className="hint" role="alert">{error}</p>;

  const accountChoices: Account[] = (accounts.data ?? []).filter((a) => !a.archived || a.id === accountId);
  const categoryChoices = categoryOptions(categories.data ?? []);
  const empty = report !== null && report.points.every((p) => p.incomeCents === 0 && p.expenseCents === 0 && p.investedCents === 0);

  const wealthCard = filtered ? (
    <section className="card trend-wealth">
      <p className="trend-wealth-note"><b>{t('wealth.title')}</b><br />{t('wealth.filtered')}</p>
    </section>
  ) : wealth.error ? (
    <p className="hint" role="alert">{wealth.error}</p>
  ) : wealthPoints.length > 0 ? (
    <section className="card trend-wealth">
      <div className="trend-wealth-head">
        <h2>{t('wealth.title')}</h2>
        <WealthLegend layers={layersOf(wealth.data?.hasPortfolio ?? false)} />
        <span className="trend-wealth-grow" />
        <WealthKindSwitch kind={kind} onKind={onKind} table={table} onTable={setTable} />
      </div>
      <div className="trend-wealth-plot">
        <WealthChart points={wealthPoints} kind={kind} table={table} selected={month} layers={layersOf(wealth.data?.hasPortfolio ?? false)} onPick={pick} tooltip />
      </div>
    </section>
  ) : null;

  return (
    <div className="reports">
      <div className="selectors">
        <Segmented<TrendPreset>
          label={t('trend.range')}
          value={preset}
          choices={PRESETS.map((p) => ({ value: p, label: t(`trend.preset.${p}`) }))}
          onChange={(p) => {
            setPreset(p);
            setPin(null);
          }}
        />
        <SelectMenu<number | 'all'>
          label={t('trend.account')}
          value={accountId ?? 'all'}
          choices={[
            { value: 'all', label: t('trend.allAccounts') },
            ...accountChoices.map((a) => ({ value: a.id, label: a.name })),
          ]}
          onChange={(value) => setAccountId(value === 'all' ? null : value)}
        />
        <SelectMenu<number | 'all'>
          label={t('trend.category')}
          value={categoryId ?? 'all'}
          choices={categoryChoices.map((c) => ({ value: c.value ?? 'all', label: c.label, indent: c.depth === 1 }))}
          onChange={(value) => setCategoryId(value === 'all' ? null : value)}
        />
      </div>

      {!report ? null : empty ? (
        <p className="empty">{t('reports.empty')}</p>
      ) : (
        <>
          <Totals report={report} />
          <div className="reports-grid">
            <section className="card">
              <h2>{t('trend.chart.cash')}</h2>
              <Chart option={charts!.cash} ariaLabel={t('trend.chart.cash')} height={CHART_HEIGHT} />
              <Legend items={[
                { color: palette.income, label: t('reports.series.income') },
                { color: palette.expense, label: t('reports.series.expense') },
                { color: palette.accent, label: t('trend.series.balance') },
              ]} />
            </section>
            <section className="card">
              <h2>{t('trend.chart.savings')}</h2>
              <Chart option={charts!.savings} ariaLabel={t('trend.chart.savings')} height={CHART_HEIGHT} />
              <Legend items={[
                { color: palette.accent, label: t('trend.series.cumulative') },
                ...(showRate ? [{ color: palette.warn, label: t('trend.series.rate') }] : []),
              ]} />
              {!showRate && <p className="hint">{t('trend.rateHint')}</p>}
            </section>
          </div>
        </>
      )}

      {wealthCard}
    </div>
  );
}
