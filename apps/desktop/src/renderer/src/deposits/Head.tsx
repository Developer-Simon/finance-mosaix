import type { DepositReport } from '@mosaix/core';
import { t } from '../i18n';
import { formatEuro } from '../reports/format';
import { formatDate, monthLabel } from './format';

/** Frühester Fälligkeitstag eines offenen Festgelds: nicht fällig und nicht beendet. */
function nextMaturity(report: DepositReport): string | null {
  let next: string | null = null;
  for (const row of report.deposits) {
    if (row.due || row.closeDate !== null || row.maturity === null) continue;
    if (next === null || row.maturity < next) next = row.maturity;
  }
  return next;
}

/** Kopf der Seite: Summe, verfügbar und gebunden, dazu die Zinsen des Jahres. */
export function Head({ report }: { report: DepositReport }) {
  const total = report.availableCents + report.boundCents;
  const share = Math.round((report.availableCents / total) * 100);
  const year = Number(report.month.slice(0, 4));
  const next = nextMaturity(report);

  return (
    <section className="dep-card dep-hero">
      <div>
        <span className="dep-lab">{t('deposits.total', { month: monthLabel(report.month) })}</span>
        <div className="dep-big num">{formatEuro(total)}</div>
        {total > 0 && (
          <div className="dep-split" role="img" aria-label={t('deposits.share', { percent: share })}>
            <i style={{ transform: `scaleX(${report.availableCents / total})` }} />
          </div>
        )}
        {!report.availableComplete && <p className="dep-sub dep-incomplete">{t('deposits.incomplete')}</p>}
        <div className="dep-keys">
          <div className="dep-key">
            <span className="dep-lab"><span className="dep-sw dep-sw-liquid" />{t('deposits.available')}</span>
            <b className="num">{formatEuro(report.availableCents)}</b>
            <span className="dep-sub">{t('deposits.countsAsCash')}</span>
          </div>
          <div className="dep-key">
            <span className="dep-lab"><span className="dep-sw dep-sw-fixed" />{t('deposits.bound')}</span>
            <b className="num">{formatEuro(report.boundCents)}</b>
            <span className="dep-sub">{t('deposits.boundDue', { amount: formatEuro(report.dueCents) })}</span>
            <span className="dep-sub">{next !== null ? t('deposits.next', { date: formatDate(next) }) : t('deposits.noNext')}</span>
          </div>
        </div>
      </div>
      <div>
        <div className="dep-int">
          <span className="dep-lab">{t('deposits.received', { year })}</span>
          <b className="num">{formatEuro(report.receivedCents)}</b>
        </div>
        <div className="dep-int">
          <span className="dep-lab">{t('deposits.expectedUntil', { year: year + 1 })}</span>
          <b className="num">{formatEuro(report.expectedCents)}</b>
          <span className="dep-sub">{t('deposits.beforeTax')}</span>
        </div>
      </div>
    </section>
  );
}
