import { useId, useMemo, useState, type ReactNode } from 'react';
import type { Account, TrendReport } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { Chart } from './Chart';
import { usePalette } from './chartTheme';
import { formatEuro } from './format';
import { useReport } from './useReport';
import { categoryOptions, flowAndRateOptions, trendRange, type TrendPreset } from './trendModel';

const CHART_HEIGHT = 260;
const PRESETS: TrendPreset[] = ['12', '24', 'year'];

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </>
  );
}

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
        <div className="value income">{formatEuro(income)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.total.expense')}</div>
        <div className="value expense">{formatEuro(expense)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.series.balance')}</div>
        <div className="value">{formatEuro(income - expense)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('trend.series.cumulative')}</div>
        <div className="value">{formatEuro(cumulative)}</div>
      </div>
    </div>
  );
}

export function TrendScreen({ api, ledger, month }: {
  api: ReportsApi;
  ledger: LedgerApi;
  month: string;
}) {
  const locale = useLocale();
  const palette = usePalette();
  const [preset, setPreset] = useState<TrendPreset>('12');
  const [accountId, setAccountId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const { from, to } = useMemo(() => trendRange(preset, month), [preset, month]);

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

  return (
    <div className="reports">
      <div className="selectors">
        <Field label={t('trend.range')}>
          {(id) => (
            <select id={id} value={preset} onChange={(e) => setPreset(e.target.value as TrendPreset)}>
              {PRESETS.map((p) => (
                <option key={p} value={p}>{t(`trend.preset.${p}`)}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('trend.account')}>
          {(id) => (
            <select id={id} value={accountId ?? 'all'} onChange={(e) => setAccountId(e.target.value === 'all' ? null : Number(e.target.value))}>
              <option value="all">{t('trend.allAccounts')}</option>
              {accountChoices.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('trend.category')}>
          {(id) => (
            <select id={id} value={categoryId ?? 'all'} onChange={(e) => setCategoryId(e.target.value === 'all' ? null : Number(e.target.value))}>
              {categoryChoices.map((c) => (
                <option key={c.value ?? 'all'} value={c.value ?? 'all'}>
                  {`${c.depth === 1 ? '\u00A0\u00A0' : ''}${c.label}`}
                </option>
              ))}
            </select>
          )}
        </Field>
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
    </div>
  );
}
