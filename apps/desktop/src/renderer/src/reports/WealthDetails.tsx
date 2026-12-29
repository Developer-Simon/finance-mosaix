import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { WealthChange, WealthPoint } from '@mosaix/core';
import { monthLabel } from '../deposits/format';
import { t, type MessageKey } from '../i18n';
import { usePalette } from './chartTheme';
import { formatEuro, formatEuroSigned } from './format';
import {
  changeRows,
  layerColor,
  wealthTotal,
  type ChangeKey,
  type ChangeRow,
  type ChartPoint,
} from './wealthModel';

/** Platz der Zeile in der gestaffelten Einblendung; ab der elften ohne weiteren Versatz. */
const step = (index: number) => ({ '--i': Math.min(index, 10) }) as CSSProperties;

/** Erläuterung unter der Bezeichnung einer Zeile, wo der Entwurf eine hat. */
const HINTS: Partial<Record<ChangeKey, MessageKey>> = {
  saved: 'wealth.change.savedHint',
  price: 'wealth.change.priceHint',
  invested: 'wealth.change.investedHint',
  transfer: 'wealth.change.transferHint',
};

/** Änderung zum Vormonat unter der Summe; sagt, warum es keine gibt. */
export function WealthDelta({ point }: { point: ChartPoint }): ReactNode {
  return (
    <div className="wealth-delta num">
      {point.empty
        ? null
        : point.cashCarried || point.savingsCarried
        ? t('wealth.missing')
        : point.deltaCents === null
          ? t('wealth.previousIncomplete')
          : (
            <>
              <span className={point.deltaCents > 0 ? 'up' : undefined}>{formatEuroSigned(point.deltaCents)}</span>
              {' '}{t('wealth.vsPrevious')}
            </>
          )}
    </div>
  );
}

/** Vermerk, wie viele Kurse des Depots fortgeschrieben sind und wie viele Positionen ohne Kurs. Null, wenn alles aktuell ist. */
export function PriceNote({ point }: { point: WealthPoint }): ReactNode {
  const { carriedPrices, unpriced } = point.portfolio;
  const parts: ReactNode[] = [];
  if (carriedPrices > 0) {
    parts.push(carriedPrices === 1 ? t('wealth.priceCarried') : t('wealth.pricesCarried', { n: carriedPrices }));
  }
  if (unpriced > 0) {
    parts.push(unpriced === 1 ? t('wealth.unpricedOne') : t('wealth.unpriced', { n: unpriced }));
  }
  if (parts.length === 0) return null;
  return (
    <span className="wealth-sub">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          <span>{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

function RowHint({ row, change, onOpenBalances }: {
  row: ChangeRow;
  change: WealthChange;
  onOpenBalances(): void;
}): ReactNode {
  if (row.key === 'new') {
    return change.newNames.length > 0 ? <small>{change.newNames.join(', ')}</small> : null;
  }
  if (row.key === 'unexplained') {
    return (
      <small>
        <button type="button" className="lnk" onClick={onOpenBalances}>{t('wealth.checkBalances')}</button>
      </small>
    );
  }
  const hint = HINTS[row.key];
  return hint ? <small>{t(hint)}</small> : null;
}

/** Veränderung zwischen den beiden letzten vollständigen Monaten des Zeitraums, als Wasserfall. */
export function WealthChangeCard({ change, onOpenBalances }: {
  change: WealthChange | null;
  onOpenBalances(): void;
}): ReactNode {
  return (
    <section className="card wealth-card wealth-change">
      <h2>{t('wealth.change')}</h2>
      {change ? (
        <>
          <span className="wealth-sub">
            {t('wealth.changeRange', { from: monthLabel(change.from), to: monthLabel(change.to) })}
          </span>
          {changeRows(change).map((row, index) => (
            <div className="wealth-ln" key={row.key} style={step(index)}>
              <span>
                {t(`wealth.change.${row.key}`)}
                <RowHint row={row} change={change} onOpenBalances={onOpenBalances} />
              </span>
              <span className="wealth-wf" aria-hidden="true">
                <i className={row.cents > 0 ? 'up' : undefined} style={{ left: `${row.left}%`, width: `${row.width}%` }} />
              </span>
              <span className="num">{formatEuroSigned(row.cents)}</span>
            </div>
          ))}
          <div className="wealth-ln sum" style={step(changeRows(change).length)}>
            <span>{t('wealth.sum')}</span>
            <span />
            <span className="num">{formatEuroSigned(change.totalCents)}</span>
          </div>
        </>
      ) : (
        <p className="note">{t('wealth.changeMissing')}</p>
      )}
    </section>
  );
}

/** Beträge des gewählten Monats je Konto und Festgeld, dazu das Depot als eine Zeile, mit dem Vermerk, woher der Stand kommt. */
export function WealthComposition({ point, onOpenPortfolio }: {
  point: WealthPoint;
  onOpenPortfolio(): void;
}): ReactNode {
  const palette = usePalette();
  const colorOf = (layer: WealthPoint['items'][number]['layer']): string =>
    layer === 'cash' ? palette.cash : layer === 'savings' ? palette.liquid : palette.fixed;
  const lines = point.items.filter((item) => item.cents !== 0);
  const hasPortfolio = point.portfolio.positions > 0;

  return (
    <section className="card wealth-card wealth-comp">
      <h2>{t('wealth.composition')}</h2>
      <span className="wealth-sub">{t('wealth.atEnd', { month: monthLabel(point.month) })}</span>
      {lines.map((item, index) => (
        <div className="wealth-ln" key={`${item.layer}-${item.id}`} style={step(index)}>
          <span>
            <span className="wealth-sw" style={{ background: colorOf(item.layer) }} />
            {item.name}
            {item.dueSince !== null && <span className="wealth-pill">{t('wealth.duePill')}</span>}
            {item.carried !== null && (
              <small>
                {item.carried === 'booked'
                  ? t('wealth.booked')
                  : t('wealth.standOf', { month: monthLabel(item.carried) })}
              </small>
            )}
          </span>
          <span className="num">{formatEuro(item.cents)}</span>
        </div>
      ))}
      {hasPortfolio && (
        <div className="wealth-ln" style={step(lines.length)}>
          <span>
            <span className="wealth-sw" style={{ background: layerColor(palette, 'portfolio') }} />
            <button type="button" className="lnk" onClick={onOpenPortfolio}>{t('wealth.layer.portfolio')}</button>
            <span className="wealth-sub">
              {point.portfolio.positions === 1
                ? t('wealth.position')
                : t('wealth.positions', { n: point.portfolio.positions })}
            </span>
            <PriceNote point={point} />
          </span>
          <span className="num">{formatEuro(point.portfolioCents)}</span>
        </div>
      )}
      <div className="wealth-ln sum" style={step(lines.length + (hasPortfolio ? 1 : 0))}>
        <span>{t('wealth.sum')}</span>
        <span className="num">{formatEuro(wealthTotal(point))}</span>
      </div>
    </section>
  );
}
