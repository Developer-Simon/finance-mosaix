import { t } from '../i18n';
import { TextField } from './AccountEntry';
import { formatRateInput } from '../deposits/format';

/** Zinssatz eines Tagesgeldkontos. Leer heißt ohne Zinssatz; gespeichert wird beim Verlassen wie in einem Textfeld. */
export function RateField({ saved, onSave }: { saved: number | null; onSave(text: string): Promise<boolean> }) {
  return <TextField label={t('accounts.rate')} saved={saved === null ? '' : formatRateInput(saved)} onSave={onSave} />;
}
