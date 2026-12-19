import { useId, useMemo, useState } from 'react';
import type { CashFlow } from '@mosaix/core';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { Chart, type ChartClick } from './Chart';
import { usePalette } from './chartTheme';
import { formatEuro } from './format';
import { flowPeriod, sankeyData, sankeyOption, type FlowUnit } from './flowModel';
import { useReport } from './useReport';

const CHART_HEIGHT = 360;
const UNITS: FlowUnit[] = ['month', 'quarter', 'year'];

/** Zahlen des Zeitraums als Text, damit das Diagramm nicht die einzige Quelle der Zahlen ist. */
function Totals({ flow }: { flow: CashFlow }) {
  const expense = flow.groups.reduce((sum, group) => sum + group.cents, 0);
  const saved = flow.investedCents + flow.keptCents;
  return (
    <div className="kpi-row">
      <div className="kpi">
        <div className="label">{t('reports.series.income')}</div>
        <div className="value income">{formatEuro(flow.incomeCents)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.reserves')}</div>
        <div className="value">{formatEuro(flow.reservesCents)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.expense')}</div>
        <div className="value expense">{formatEuro(expense)}</div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.saved')}</div>
        <div className="value">{formatEuro(saved)}</div>
      </div>
    </div>
  );
}

/** Gruppen und „Gespart“ sind klickbar; Unterkategorien nicht. */
const isExpandable = (name: string) => name === 'saved' || (name.startsWith('cat:') && name.split(':').length === 2);

export function FlowScreen({ api, month }: { api: ReportsApi; month: string }) {
  const locale = useLocale();
  const palette = usePalette();
  const unitId = useId();
  const [unit, setUnit] = useState<FlowUnit>('month');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const { from, to } = useMemo(() => flowPeriod(month, unit), [month, unit]);
  const { data: flow, error } = useReport(() => api.flow({ from, to }), [api, from, to]);

  const option = useMemo(
    () => (flow
      ? sankeyOption(
        sankeyData(flow, expanded, {
          income: t('reports.series.income'),
          reserves: t('flow.reserves'),
          saved: t('flow.saved'),
          invested: t('flow.invested'),
          kept: t('flow.kept'),
          uncategorized: t('reports.uncategorized'),
        }, palette),
        palette,
      )
      : null),
    // locale: the node labels are translated when the option is built.
    [flow, expanded, palette, locale],
  );

  const onClick = (p: ChartClick) => {
    if (!isExpandable(p.name)) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(p.name)) next.delete(p.name);
      else next.add(p.name);
      return next;
    });
  };

  const empty = flow !== null && flow.incomeCents === 0 && flow.reservesCents === 0
    && flow.groups.length === 0 && flow.investedCents === 0 && flow.keptCents === 0;

  return (
    <div className="reports">
      <div className="selectors">
        <label htmlFor={unitId}>{t('flow.unit.label')}</label>
        <select id={unitId} value={unit} onChange={(e) => setUnit(e.target.value as FlowUnit)}>
          {UNITS.map((u) => (
            <option key={u} value={u}>{t(`flow.unit.${u}`)}</option>
          ))}
        </select>
      </div>

      {error ? (
        <p className="hint" role="alert">{error}</p>
      ) : !flow || !option ? null : empty ? (
        <p className="empty">{t('reports.empty')}</p>
      ) : (
        <>
          <Totals flow={flow} />
          <section className="card">
            <h2>{t('flow.chart')}</h2>
            <Chart option={option} ariaLabel={t('flow.chart')} height={CHART_HEIGHT} onClick={onClick} />
            {flow.reservesCents > 0 && <p className="hint">{t('flow.reserveHint')}</p>}
          </section>
        </>
      )}
    </div>
  );
}
