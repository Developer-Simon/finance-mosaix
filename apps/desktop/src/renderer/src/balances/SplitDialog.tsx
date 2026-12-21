import { useEffect, useState } from 'react';
import type { SplitProposal } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import { t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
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

  return (
    <Modal open onClose={onClose} label={t('balances.split.start')} className="balances-dialog">
      <h2>{t('balances.split.start')}</h2>
      {proposal !== null && (
        <>
          <table className="balances-table balances-split">
            <thead>
              <tr>
                <th scope="col">{t('balances.col.account')}</th>
                <th scope="col" className="num">{t('balances.split.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {proposal.amounts.map((a) => (
                <tr key={a.accountId}>
                  <td>{a.name}</td>
                  <td className="num">{formatEuro(a.cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {remainderName !== null && (
            <p className="hint">{t('balances.split.text', { account: remainderName })}</p>
          )}
        </>
      )}
      {error !== null && <p className="hint warn" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={proposal === null || busy} onClick={() => void apply()}>
          {t('balances.split.confirm')}
        </button>
      </div>
    </Modal>
  );
}
