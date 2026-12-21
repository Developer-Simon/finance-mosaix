import { useEffect, useState } from 'react';
import type { BankAccount, MergePreview } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import { t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { DialogHead } from './DialogHead';
import { dialogErrorText } from './errorText';

export interface MergeDialogProps {
  api: BalancesApi;
  /** Konto, das in das Ziel aufgeht. */
  source: BankAccount;
  target: BankAccount;
  onClose(): void;
  onMerged(): void;
}

/** Dialog „Bankkonten zusammenlegen“: zeigt die Monate mit abweichenden Ständen vor dem Zusammenlegen. */
export function MergeDialog({ api, source, target, onClose, onMerged }: MergeDialogProps) {
  useLocale();
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.mergePreview(source.id, target.id)
      .then((result) => {
        if (alive) setPreview(result);
      })
      .catch((err: unknown) => {
        if (alive) setError(dialogErrorText(err));
      });
    return () => {
      alive = false;
    };
  }, [api, source.id, target.id]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.mergeBankAccount(source.id, target.id);
      onMerged();
    } catch (err) {
      setError(dialogErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('balances.merge.title')} className="balances-dialog balances-merge">
      <DialogHead
        icon="bank"
        title={t('balances.merge.title')}
        subtitle={t('balances.merge.subtitle', { source: source.name, target: target.name })}
      />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <h3>{t('balances.merge.months')}</h3>
      {preview !== null && preview.differing.length === 0 && <p>{t('balances.merge.none')}</p>}
      {preview !== null && preview.differing.length > 0 && (
        <ul className="balances-merge-months">
          {preview.differing.map((d) => (
            <li key={d.month}>
              {t('balances.merge.month', {
                month: d.month,
                source: formatEuro(d.sourceCents),
                target: formatEuro(d.targetCents),
              })}
            </li>
          ))}
        </ul>
      )}
      <p>{t('balances.merge.target', { target: target.name })}</p>
      <p className="dlg-note warn"><Icon name="alert" />{t('balances.merge.warning')}</p>

      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={busy || preview === null} onClick={() => void confirm()}>
          {t('balances.merge.confirm')}
        </button>
      </div>
    </Modal>
  );
}
