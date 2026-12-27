import { useState } from 'react';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { Modal } from '../ui/Modal';

export interface CloseDialogProps {
  /** Vorgabe: die Fälligkeit, wenn sie erreicht ist, sonst heute. */
  defaultDate: string;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onSave(date: string): Promise<void>;
  onClose(): void;
}

/** Festgeld von Hand als beendet markieren: nach dem Datum fragen. */
export function CloseDialog({ defaultDate, onSave, onClose }: CloseDialogProps) {
  useLocale();
  const [date, setDate] = useState(defaultDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy || date === '') return;
    setBusy(true);
    setError(null);
    try {
      await onSave(date);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('deposits.markEnded')} className="dep-dialog">
      <DialogHead icon="deposits" title={t('deposits.markEnded')} />
      <form
        className="dep-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="wide">
          {t('deposits.endDate')}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <p className="wide dep-sub">{t('deposits.endNote')}</p>
        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={busy || date === ''}>{t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
