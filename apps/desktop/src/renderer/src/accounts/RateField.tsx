import { useId, useState } from 'react';
import type { RateChange } from '@mosaix/core';
import { t } from '../i18n';
import { formatDate, formatRate, formatRateInput, parseRateMilli } from '../deposits/format';
import { Icon } from '../shell/icons';
import { TextField } from './AccountEntry';

/**
 * Zinssatz eines Bankkontos. Leer heißt ohne Zinssatz; gespeichert wird beim Verlassen wie in einem Textfeld.
 * Mit `hint` steht darunter, dass das Konto dann auch unter „Fest- & Tagesgeld“ erscheint.
 * Darunter die datierten Zinsänderungen: Hinzufügen und Entfernen speichern die ganze Liste über `onChanges`.
 */
export function RateField({ saved, onSave, hint, changes, onChanges }: {
  saved: number | null;
  onSave(text: string): Promise<boolean>;
  hint: boolean;
  /** Datierte Zinsänderungen, aufsteigend nach Datum. */
  changes: RateChange[];
  /** Speichert die ganze Liste; liefert false bei Fehler. */
  onChanges(next: RateChange[]): Promise<boolean>;
}) {
  const dateId = useId();
  const rateId = useId();
  const [date, setDate] = useState('');
  const [rate, setRate] = useState('');
  const rateMilli = parseRateMilli(rate);

  // Gleiches Datum ersetzt den Eintrag; die Liste bleibt aufsteigend nach Datum.
  const add = async () => {
    if (date === '' || rateMilli === null) return;
    const next = [...changes.filter((c) => c.from !== date), { from: date, rateMilli }]
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    if (await onChanges(next)) {
      setDate('');
      setRate('');
    }
  };

  return (
    <>
      <TextField label={t('accounts.rate')} saved={saved === null ? '' : formatRateInput(saved)} onSave={onSave} />
      {hint && <p className="acct-bank-note">{t('accounts.rateHint')}</p>}
      <div className="acct-rate">
        <span className="acct-rate-title">{t('accounts.rateChanges')}</span>
        <p className="acct-bank-note">{t('accounts.rateChange.hint')}</p>
        {changes.length > 0 && (
          <ul className="acct-rate-list">
            {changes.map((change) => (
              <li key={change.from}>
                <span className="num">{t('accounts.rateChange.item', { date: formatDate(change.from), rate: formatRate(change.rateMilli) })}</span>
                <button
                  type="button"
                  className="btn icon-only acct-rate-remove"
                  aria-label={t('accounts.rateChange.remove', { date: formatDate(change.from) })}
                  title={t('accounts.rateChange.remove', { date: formatDate(change.from) })}
                  onClick={() => void onChanges(changes.filter((c) => c.from !== change.from))}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="acct-rate-add">
          <div className="field">
            <label htmlFor={dateId}>{t('accounts.rateChange.date')}</label>
            <input id={dateId} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={rateId}>{t('accounts.rateChange.rate')}</label>
            <input id={rateId} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </div>
          <button type="button" className="btn" disabled={date === '' || rateMilli === null} onClick={() => void add()}>
            {t('accounts.rateChange.add')}
          </button>
        </div>
      </div>
    </>
  );
}
