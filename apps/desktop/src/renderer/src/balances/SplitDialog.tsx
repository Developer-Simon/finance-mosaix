import { useEffect, useState, type CSSProperties } from 'react';
import type { SplitProposal } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import { t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { DialogHead } from './DialogHead';
import { dialogErrorText } from './errorText';

export interface SplitDialogProps {
  api: BalancesApi;
  month: string;
  onClose(): void;
  onChanged(): void;
}

/** Dialog „Anfangskapital aufteilen“: zeigt die vorgeschlagenen Beträge und wendet sie nach Bestätigung an. */
export function SplitDialog({ api, month, onClose, onChanged }: SplitDialogProps) {
  useLocale();
  const [proposal, setProposal] = useState<SplitProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.split(month)
      .then((value) => {
        if (alive) setProposal(value);
      })
      .catch((err: unknown) => {
        if (alive) setError(dialogErrorText(err));
      });
    return () => {
      alive = false;
    };
  }, [api, month]);

  const remainder = proposal?.remainderAccountId ?? null;
  const remainderName = proposal?.amounts.find((a) => a.accountId === remainder)?.name ?? null;

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.applySplit(month);
      onChanged();
      onClose();
    } catch (err) {
      setError(dialogErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const sum = proposal?.amounts.reduce((total, a) => total + a.cents, 0) ?? 0;

  return (
    <Modal open onClose={onClose} label={t('balances.split.start')} className="balances-dialog">
      <DialogHead icon="split" title={t('balances.split.start')} subtitle={t('balances.split.subtitle')} />
      {proposal !== null && (
        <>
          <ul className="dlg-list" aria-label={t('balances.col.account')}>
            {proposal.amounts.map((a, index) => (
              <li
                key={a.accountId}
                className={`dlg-row${a.accountId === remainder ? ' rest' : ''}`}
                style={{ '--i': index } as CSSProperties}
              >
                <span className="dlg-dot" aria-hidden="true">{a.name.slice(0, 1).toUpperCase()}</span>
                <span className="dlg-name">
                  {a.name}
                  {a.accountId === remainder && <em>{t('balances.split.remainder')}</em>}
                </span>
                <span className="dlg-amount">{formatEuro(a.cents)}</span>
              </li>
            ))}
          </ul>
          <div className="dlg-sum">
            <span>{t('balances.split.sum')}</span>
            <strong>{formatEuro(sum)}</strong>
          </div>
          {remainderName !== null && (
            <p className="dlg-note"><Icon name="info" />{t('balances.split.text', { account: remainderName })}</p>
          )}
        </>
      )}
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={proposal === null || busy} onClick={() => void apply()}>
          <Icon name="check" />{t('balances.split.confirm')}
        </button>
      </div>
    </Modal>
  );
}
