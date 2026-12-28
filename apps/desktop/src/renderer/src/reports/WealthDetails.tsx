import type { CSSProperties, ReactNode } from 'react';
import type { WealthChange, WealthPoint } from '@mosaix/core';
import { monthLabel } from '../deposits/format';
import { t, type MessageKey } from '../i18n';
import { usePalette } from './chartTheme';
import { formatEuro, formatEuroSigned } from './format';
import { changeRows, wealthTotal, type ChangeKey, type ChangeRow } from './wealthModel';

/** Erläuterung unter der Bezeichnung einer Zeile, wo der Entwurf eine hat. */
/** Platz der Zeile in der gestaffelten Einblendung; ab der elften ohne weiteren Versatz. */
const step = (index: number) => ({ '--i': Math.min(index, 10) }) as CSSProperties;

const HINTS: Partial<Record<ChangeKey, MessageKey>> = {
  saved: 'wealth.change.savedHint',
  invested: 'wealth.change.investedHint',
  transfer: 'wealth.change.transferHint',
};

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

/** Beträge des gewählten Monats je Konto und Festgeld, mit dem Vermerk, woher der Stand kommt. */
export function WealthComposition({ point }: { point: WealthPoint }): ReactNode {
  const palette = usePalette();
  const colorOf = (layer: WealthPoint['items'][number]['layer']): string =>
    layer === 'cash' ? palette.cash : layer === 'savings' ? palette.liquid : palette.fixed;

  return (
    <section className="card wealth-card wealth-comp">
      <h2>{t('wealth.composition')}</h2>
      <span className="wealth-sub">{t('wealth.atEnd', { month: monthLabel(point.month) })}</span>
      {point.items.filter((item) => item.cents !== 0).map((item, index) => (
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
      <div className="wealth-ln sum" style={step(point.items.filter((item) => item.cents !== 0).length)}>
        <span>{t('wealth.sum')}</span>
        <span className="num">{formatEuro(wealthTotal(point))}</span>
      </div>
    </section>
  );
}
