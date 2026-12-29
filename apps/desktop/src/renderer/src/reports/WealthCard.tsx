import type { ReactNode } from 'react';
import type { WealthPoint, WealthReport } from '@mosaix/core';
import { monthLabel } from '../deposits/format';
import { t } from '../i18n';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Icon } from '../shell/icons';
import { usePalette } from './chartTheme';
import { formatEuro, formatEuroSigned, formatPercent } from './format';
import { PriceNote } from './WealthDetails';
import { centsOf, layerColor, layersOf, wealthShares, wealthTotal } from './wealthModel';

/** Veränderung zum Vormonat; sagt, warum es keine gibt. Ohne Block-Elemente, weil die Karte ein Knopf ist. */
function Delta({ point }: { point: WealthPoint }): ReactNode {
  if (point.cashCarried || point.savingsCarried) return <span>{t('wealth.missing')}</span>;
  if (point.deltaCents === null) return <span>{t('wealth.previousIncomplete')}</span>;
  return (
    <span className={point.deltaCents > 0 ? 'up' : undefined}>
      {formatEuroSigned(point.deltaCents)} {t('wealth.vsPrevious')}
    </span>
  );
}

/** Karte des Vermögens in der Übersicht; öffnet die Seite „Vermögen“. Den Monat nimmt sie aus dem Punkt. */
export function WealthCard({ report, onOpen }: { report: WealthReport; onOpen(): void }): ReactNode {
  const palette = usePalette();
  const point = report.points[report.points.length - 1];
  if (!point || (!report.hasDeposits && !report.hasPortfolio)) return null;

  const shares = wealthShares(point);
  const shareOf = (id: string): number | null => shares.find((row) => row.id === id)?.share ?? null;

  return (
    <button type="button" className="kpi kpi-action wealth-mini" onClick={onOpen}>
      <span className="wealth-mini-top">
        <span className="label">{t('wealth.cardTitle', { month: monthLabel(point.month) })}</span>
        <Icon name="chevron" />
      </span>
      <span className="wealth-mini-head">
        <span className="value num">
          <AnimatedNumber value={wealthTotal(point)} format={formatEuro} />
        </span>
        <span className="change num"><Delta point={point} /></span>
        <PriceNote point={point} />
      </span>
      <span className="wealth-mini-bar" aria-hidden="true">
        {shares.filter((row) => row.cents > 0).map((row) => (
          <span key={row.id} style={{ flexGrow: row.cents, background: layerColor(palette, row.id) }} />
        ))}
      </span>
      <span className="wealth-mini-layers">
        {layersOf(report.hasPortfolio).map((id) => {
          const share = shareOf(id);
          return (
            <span key={id}>
              <span className="lab">
                <span className="wealth-sw" style={{ background: layerColor(palette, id) }} />
                {t(`wealth.layer.${id}`)}
              </span>
              <b className="num">
                <AnimatedNumber value={centsOf(point, id)} format={formatEuro} />
              </b>
              {share !== null && <small className="num">{formatPercent(share)}</small>}
            </span>
          );
        })}
      </span>
    </button>
  );
}
