import { errorText, t } from '../i18n';

/** Fehlertext eines Dialogs: `invalid_amount` hat einen Balances-Schlüssel, sonst der allgemeine Code-Text. */
export function dialogErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'invalid_amount') return t('balances.error.invalid_amount');
  return errorText(err);
}
