import type { DepositTerms } from '@mosaix/core';
import { t } from '../i18n';
import { formatEuro } from '../reports/format';
import { formatDate, formatRate } from './format';

const DAY_MS = 864e5;

/** Anteil der Laufzeit, der um ist, zwischen 0 und 1. */
function elapsed(start: string, maturity: string, today: string): number {
  const span = Date.parse(maturity) - Date.parse(start);
  if (span <= 0) return 1;
  return Math.max(0, Math.min(1, (Date.parse(today) - Date.parse(start)) / span));
}

/**
 * Vertrag eines Festgelds: Fortschritt über die Laufzeit mit Beginn, Restzeit und Fälligkeit,
 * darunter die Vertragsdaten und die Zinsen gesamt.
 */
export function DepositFacts({ terms, ended, maturity, today, totalInterestCents }: {
  terms: DepositTerms;
  /** Beendet: kein Fortschritt und keine Restzeit mehr. */
  ended: boolean;
  maturity: string | null;
  today: string;
  totalInterestCents: number | null;
}) {
  const days = maturity === null ? 0 : Math.round((Date.parse(maturity) - Date.parse(today)) / DAY_MS);
  return (
    <>
      {maturity !== null && (
        <>
          {!ended && (
            <div className="dep-prog" role="presentation">
              <i style={{ transform: `scaleX(${elapsed(terms.start, maturity, today)})` }} />
            </div>
          )}
          <div className="dep-between num">
            <span>{formatDate(terms.start)}</span>
            <span>{!ended && days > 0 ? t('deposits.daysLeft', { n: days }) : ''}</span>
            <span>{formatDate(maturity)}</span>
          </div>
        </>
      )}
      <dl className="dep-facts num">
        {terms.saving && (
          <>
            <dt>{t('deposits.saving')}</dt>
            <dd>{formatEuro(terms.saving.cents)}, {t(`deposits.every.${terms.saving.everyMonths}`)}</dd>
          </>
        )}
        <dt>{t(terms.saving ? 'deposits.startCapital' : 'deposits.principal')}</dt>
        <dd>{formatEuro(terms.principalCents)}</dd>
        <dt>{t('deposits.rate')}</dt>
        <dd>{formatRate(terms.rateMilli)}</dd>
        <dt>{t('deposits.term')}</dt>
        <dd>{terms.months === 0 ? t('deposits.openEnd') : t('deposits.termMonths', { n: terms.months })}</dd>
        <dt>{t('deposits.dlg.mode')}</dt>
        <dd>{terms.saving ? t('deposits.mode.plan') : t(`deposits.mode.${terms.mode}`)}</dd>
        <dt>{t('deposits.interestTotal')}</dt>
        <dd>{totalInterestCents === null ? '–' : formatEuro(totalInterestCents)}</dd>
      </dl>
    </>
  );
}
