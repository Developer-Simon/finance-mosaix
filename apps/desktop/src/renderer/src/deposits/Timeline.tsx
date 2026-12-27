import type { CSSProperties } from 'react';
import type { DepositReport } from '@mosaix/core';
import { t } from '../i18n';
import { formatEuro } from '../reports/format';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import type { Selection } from './DepositsScreen';
import { laneOf, position, referenceDate, savingsWidth, visibleDeposits, type Lane } from './timelineModel';
import { formatDate, formatRate } from './format';

const NO_VALUE = '–';

/** Beschriftung der Lage eines Balkens, je nach Art der Zeile. */
function labelText(lane: Lane): string {
  const { kind, date } = lane.label;
  const day = date !== null ? formatDate(date) : '';
  if (kind === 'until') return t('deposits.until', { date: day });
  if (kind === 'due') return t('deposits.dueSince', { date: day });
  if (kind === 'repaid') return t('deposits.repaidOn', { date: day });
  if (kind === 'ended') return t('deposits.endedOn', { date: day });
  if (kind === 'open_end') return t('deposits.openEnd');
  return t('deposits.noTerms');
}

/** Zeitleiste über drei Jahre: Tagesgeld zuerst, dann die sichtbaren Festgelder in Berichtsreihenfolge. */
export function Timeline({ report, selection, onSelect }: {
  report: DepositReport;
  selection: Selection;
  onSelect(selection: Selection): void;
}) {
  const firstYear = Number(report.month.slice(0, 4));
  const { today } = report;
  // Der Strich und die Füllung folgen dem gezeigten Monat; er liegt immer im ersten Jahr des Fensters.
  const asOf = referenceDate(report.month, today);
  const marker = <span className="dep-today" style={{ transform: `translateX(${position(asOf, firstYear)}%)` }} />;
  const deposits = visibleDeposits(report.deposits, firstYear);
  const savingsEnd = savingsWidth(firstYear, asOf);

  return (
    <section className="dep-card">
      <div className="dep-tl-head">
        <span>{t('deposits.list')}</span>
        <div className="dep-axis">
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ left: `${(i * 100) / 3}%` }}>{firstYear + i}</span>
          ))}
        </div>
        <span className="dep-r">{t('deposits.stand')}</span>
      </div>

      {report.savings.map((account) => {
        const selected = selection?.kind === 'savings' && selection.id === account.bankAccountId;
        return (
          <button
            key={`s${account.bankAccountId}`}
            type="button"
            className="dep-row"
            aria-expanded={selected}
            onClick={() => onSelect({ kind: 'savings', id: account.bankAccountId })}
          >
            <span className="dep-row-name">
              <b title={account.name}>{account.name}</b>
              <small>{account.rateMilli !== null ? t('deposits.rateVariable', { rate: formatRate(account.rateMilli) }) : t('deposits.rateMissing')}</small>
            </span>
            <span className="dep-lane">
              <span className="dep-bar dep-bar-liquid dep-bar-cut" style={{ left: '0%', width: `${savingsEnd}%` }} />
              <span className="dep-follow" style={{ transform: `translateX(${Math.max(0, savingsEnd - 2)}%)` }}>
                <span className="dep-tag">{t('deposits.anytime')}</span>
              </span>
              {marker}
            </span>
            <span className="dep-r num"><b>{account.standCents === null ? NO_VALUE : <AnimatedNumber value={account.standCents} format={formatEuro} />}</b></span>
          </button>
        );
      })}

      {deposits.map((row) => {
        const { deposit } = row;
        const selected = selection?.kind === 'deposit' && selection.id === deposit.id;
        const lane = laneOf(row, firstYear, today, asOf);
        const bar = lane.bar;
        const at = lane.label.at;
        const labelStyle = lane.label.side === 'inside' ? { right: `${100 - at}%` } : { left: `${at}%` };
        return (
          <button
            key={`d${deposit.id}`}
            type="button"
            className="dep-row"
            aria-expanded={selected}
            onClick={() => onSelect({ kind: 'deposit', id: deposit.id })}
          >
            <span className="dep-row-name">
              <b title={deposit.name}>{deposit.name}</b>
              <small>
                {deposit.terms !== null ? t('deposits.rateFixed', { rate: formatRate(deposit.terms.rateMilli) }) : t('deposits.rateMissing')}
                {row.due && <span className="dep-pill dep-pill-warn">{t('deposits.due')}</span>}
              </small>
            </span>
            <span className="dep-lane">
              {bar !== null && (
                <span
                  className={`dep-bar${row.due ? ' dep-bar-due' : ''}${bar.cutStart ? ' dep-bar-cut' : ''}${bar.cutEnd ? ' dep-bar-cut-end' : ''}${bar.open ? ' dep-bar-open' : ''}`}
                  style={{ left: `${bar.left}%`, width: `${Math.max(0.8, bar.width)}%` } as CSSProperties}
                >
                  {!row.due && !bar.open && <i style={{ transform: `scaleX(${bar.progress})` }} />}
                </span>
              )}
              <span className="dep-tag" style={labelStyle}>{labelText(lane)}</span>
              {marker}
            </span>
            <span className="dep-r num"><b><AnimatedNumber value={row.stand.cents} format={formatEuro} /></b></span>
          </button>
        );
      })}
    </section>
  );
}
