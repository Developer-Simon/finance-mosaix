import type { DepositDetail } from '@mosaix/core';
import { BalanceCell } from '../balances/BalanceCell';
import { t } from '../i18n';
import { formatEuro } from '../reports/format';
import { monthLabel } from './format';

type Month = DepositDetail['months'][number];

/** Quelle eines Monatsstands: berechnet, von Hand eingetragen oder aus Excel. */
function sourceText(kind: Month['stand']['kind']): string {
  if (kind === 'manual') return t('deposits.source.manual');
  if (kind === 'excel') return t('deposits.source.excel');
  return t('deposits.source.computed');
}

/**
 * Stände der letzten Monate. Bearbeitbare Stände sind Schaltflächen wie in den Kontoständen;
 * `onSave` wirft bei Ablehnung, dann zeigt die Zelle den Fehler.
 */
export function DepositStands({ months, onSave }: {
  months: Month[];
  onSave(month: string, input: string): Promise<void>;
}) {
  return (
    <>
      <h3>{t('deposits.stands')}</h3>
      {months.map((row) => {
        const name = monthLabel(row.month);
        return (
          <div key={row.month} className="dep-li">
            <span>{name}</span>
            <span className="dep-src">{sourceText(row.stand.kind)}</span>
            {row.editable ? (
              <BalanceCell
                label={t('deposits.standOf', { month: name })}
                cents={row.stand.cents}
                expression={row.stand.expression}
                onSave={(input) => onSave(row.month, input)}
              />
            ) : (
              <span className="num">{formatEuro(row.stand.cents)}</span>
            )}
          </div>
        );
      })}
    </>
  );
}
