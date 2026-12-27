import { useMemo, useState, type CSSProperties } from 'react';
import type { DepositReport } from '@mosaix/core';
import { t } from '../i18n';
import { Chart } from '../reports/Chart';
import { usePalette } from '../reports/chartTheme';
import { formatEuro } from '../reports/format';
import { chartOption, tableRows, type ChartKind } from './chartModel';
import { monthLabel } from './format';

/** Diagramm der Stände oder Zinsen mit Umschalter zur Tabelle. */
export function DepositChart({ report }: { report: DepositReport }) {
  const [kind, setKind] = useState<ChartKind>('stands');
  const [table, setTable] = useState(false);
  const palette = usePalette();
  const option = useMemo(() => chartOption(report, kind, palette), [report, kind, palette]);
  const year = Number(report.month.slice(0, 4));
  const ariaLabel = kind === 'stands'
    ? t('deposits.chart.standsLabel', { year })
    : t('deposits.chart.interestLabel', { from: year, to: year + 1 });

  return (
    <section className="dep-card">
      <div className="dep-ch-head">
        <div className="dep-seg" role="group" aria-label={t('deposits.chart')} style={{ '--i': kind === 'interest' ? 1 : 0 } as CSSProperties}>
          <button type="button" aria-pressed={kind === 'stands'} onClick={() => setKind('stands')}>{t('deposits.chart.stands')}</button>
          <button type="button" aria-pressed={kind === 'interest'} onClick={() => setKind('interest')}>{t('deposits.chart.interest')}</button>
        </div>
        <div className="dep-legend">
          <span><i className="dep-sw dep-sw-liquid" />{t('deposits.savings')}</span>
          <span><i className="dep-sw dep-sw-fixed" />{t('deposits.fixed')}</span>
          {kind === 'interest' && <span><i className="dep-sw dep-sw-expected" />{t('deposits.expected')}</span>}
        </div>
        <span className="dep-grow" />
        <button type="button" className="btn dep-ghost" onClick={() => setTable((on) => !on)}>
          {table ? t('deposits.asChart') : t('deposits.asTable')}
        </button>
      </div>
      <div className="dep-plot">
        {table ? (
          <table className="dep-table num">
            <thead>
              <tr>
                <th scope="col">{t('deposits.month')}</th>
                <th scope="col">{t('deposits.savings')}</th>
                <th scope="col">{t('deposits.fixed')}</th>
                <th scope="col">{kind === 'stands' ? t('deposits.sum') : t('deposits.expected')}</th>
              </tr>
            </thead>
            <tbody>
              {tableRows(report, kind).map((row) => (
                <tr key={row.month}>
                  <th scope="row">{monthLabel(row.month)}</th>
                  <td>{formatEuro(row.savingsCents)}</td>
                  <td>{formatEuro(row.depositCents)}</td>
                  <td>{formatEuro(row.lastCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Chart option={option} ariaLabel={ariaLabel} height={230} />
        )}
      </div>
    </section>
  );
}
