import type { DepositReport } from '@mosaix/core';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { formatDate } from './format';

/** Ein Hinweis je fälligem Festgeld, mit dem Betrag der passenden Buchung oder dem Vermerk, dass keine da ist. */
export function DueHints({ report, onCheck }: { report: DepositReport; onCheck(id: number): void }) {
  const due = report.deposits.filter((row) => row.due && row.maturity !== null);
  return (
    <>
      {due.map((row) => (
        <div key={row.deposit.id} className="dep-hint">
          <Icon name="alert" />
          <div className="dep-hint-text">
            <b>{t('deposits.hint.due', { name: row.deposit.name, date: formatDate(row.maturity!) })}</b>
            <span>
              {row.suggestedCents !== null
                ? t('deposits.hint.match', { amount: formatEuro(row.suggestedCents) })
                : t('deposits.hint.noMatch')}
            </span>
          </div>
          <button type="button" className="btn" onClick={() => onCheck(row.deposit.id)}>{t('deposits.check')}</button>
        </div>
      ))}
    </>
  );
}
