import { t } from '../i18n';
import { TextField } from './AccountEntry';
import { formatRateInput } from '../deposits/format';

/**
 * Zinssatz eines Bankkontos. Leer heißt ohne Zinssatz; gespeichert wird beim Verlassen wie in einem Textfeld.
 * Mit `hint` steht darunter, dass das Konto dann auch unter „Fest- & Tagesgeld“ erscheint.
 */
export function RateField({ saved, onSave, hint }: { saved: number | null; onSave(text: string): Promise<boolean>; hint: boolean }) {
  return (
    <>
      <TextField label={t('accounts.rate')} saved={saved === null ? '' : formatRateInput(saved)} onSave={onSave} />
      {hint && <p className="acct-bank-note">{t('accounts.rateHint')}</p>}
    </>
  );
}
