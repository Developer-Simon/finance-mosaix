import { useState } from 'react';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { Modal } from '../ui/Modal';

export interface DeleteDialogProps {
  name: string;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onDelete(): Promise<void>;
  onClose(): void;
}

/** Rückfrage vor dem Löschen eines Festgelds. Der Fokus liegt zuerst auf „Abbrechen“. */
export function DeleteDialog({ name, onDelete, onClose }: DeleteDialogProps) {
  useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('deposits.deleteTitle')} className="dep-dialog dep-confirm">
      <DialogHead icon="trash" title={t('deposits.deleteTitle')} />
      <div className="dep-form">
        <p className="wide">{t('deposits.deleteConfirm', { name })}</p>
        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose} autoFocus>{t('common.cancel')}</button>
          <button type="button" className="btn danger dep-danger" disabled={busy} onClick={() => void submit()}>{t('deposits.delete')}</button>
        </div>
      </div>
    </Modal>
  );
}
