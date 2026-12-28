import { useCallback, useEffect, useRef, useState } from 'react';
import type { InterestBooking } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { formatDate } from './format';

/** Nach dem letzten Tastendruck wartet die Suche so lange. */
const DEBOUNCE_MS = 200;
/** Wie viele Treffer die Suche liefert; steht auch in der Kernfunktion. */
const LIMIT = 50;

export interface InterestDialogProps {
  open: boolean;
  api: DepositsApi;
  /** Das Bankkonto, dem die gewählte Buchung als Zins zugeordnet wird. */
  bankAccountId: number;
  /** Ordnet die Buchung zu; wirft bei Ablehnung, dann bleibt der Dialog offen und zeigt die Meldung. */
  onPick(candidate: InterestBooking): Promise<void>;
  onClose(): void;
}

/** Dialog „Buchung als Zins zuordnen“: Buchungen, die noch nicht zählen; Suche nach Text, ein Klick ordnet zu. */
export function InterestDialog({ open, api, bankAccountId, onPick, onClose }: InterestDialogProps) {
  useLocale();
  const [query, setQuery] = useState('');
  // null, solange die erste Antwort fehlt; danach die Treffer der letzten Suche.
  const [rows, setRows] = useState<InterestBooking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  // Jede Suche bekommt eine Nummer; nur die Antwort der neuesten Suche wird angezeigt.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const search = useCallback((q: string) => {
    seq.current += 1;
    const mine = seq.current;
    api.interestCandidates(bankAccountId, q).then(
      (found) => {
        if (mine !== seq.current) return;
        setRows(found);
        setError(null);
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setError(errorText(err));
      },
    );
  }, [api, bankAccountId]);

  // Beim Öffnen die neuesten Buchungen; danach sucht das Tippen mit Verzögerung.
  useEffect(() => {
    if (!open) return;
    search('');
    return () => {
      seq.current += 1;
      clearTimeout(timer.current);
    };
  }, [open, search]);

  const onQuery = (value: string) => {
    setQuery(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(value), DEBOUNCE_MS);
  };

  const pick = async (candidate: InterestBooking) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onPick(candidate);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label={t('deposits.interest.dialog.title')} className="dep-dialog">
      <DialogHead icon="link" title={t('deposits.interest.dialog.title')} subtitle={t('deposits.interest.dialog.hint')} />
      <div className="dep-form">
        <label className="wide">
          {t('deposits.pick.search')}
          <input
            type="search"
            aria-label={t('deposits.pick.search')}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
        </label>

        <div className="wide dep-choose" role="group" aria-label={t('deposits.interest.dialog.results')}>
          {rows !== null && rows.length === 0 && <p className="dep-sub">{t('deposits.pick.none')}</p>}
          {(rows ?? []).map((c) => (
            <button key={c.transactionId} type="button" className="dep-choose-row" disabled={busy} onClick={() => void pick(c)}>
              <span className="dep-booking-text">
                <span title={c.text}>{c.text}</span>
                <span className="dep-sub">{formatDate(c.date)}</span>
              </span>
              <span className="num">{formatEuro(c.cents)}</span>
            </button>
          ))}
        </div>
        {rows !== null && rows.length === LIMIT && <p className="wide dep-sub">{t('deposits.pick.limit')}</p>}

        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}
