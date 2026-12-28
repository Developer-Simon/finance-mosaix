import { useEffect, useRef, useState } from 'react';
import type { DuplicateChoice, DuplicatePreview, Transaction } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { DuplicateCompare } from './DuplicateCompare';
import { DuplicateSearch } from './DuplicateSearch';
import type { Lookups } from './listModel';

/** Dialog „Doppelte Buchung zusammenführen“: Partner suchen, vergleichen, zusammenführen. */
export function DuplicateDialog({ open, api, lookups, first, second, onMerge, onClose }: {
  open: boolean;
  api: LedgerApi;
  lookups: Lookups;
  /** Angeklickte Buchung. */
  first: Transaction;
  /** null: zuerst die Partnersuche. */
  second: Transaction | null;
  /** Führt zusammen; wirft bei einem Fehler, damit der Dialog ihn zeigt. */
  onMerge(ids: [number, number], choice: DuplicateChoice, date: string): Promise<void>;
  onClose(): void;
}) {
  useLocale();
  const [partner, setPartner] = useState<Transaction | null>(second);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<DuplicatePreview | null>(null);
  const [choice, setChoice] = useState<DuplicateChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Sperrt schon vor dem nächsten Render, damit ein Doppelklick nur einmal sendet.
  const sending = useRef(false);
  const step = useRef<HTMLDivElement>(null);
  const partnerId = partner?.id ?? null;

  useEffect(() => {
    setPreview(null);
    setError(null);
    if (partnerId === null) return;
    let live = true;
    api.duplicateCheck([first.id, partnerId]).then(
      (result) => {
        if (!live) return;
        setPreview(result);
        setChoice(result.preset);
      },
      (err: unknown) => {
        if (live) setError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [api, first.id, partnerId]);

  // Der angeklickte Treffer ist verschwunden; der Fokus bleibt im Dialog.
  useEffect(() => {
    if (preview !== null) step.current?.focus();
  }, [preview]);

  const confirm = async () => {
    if (partnerId === null || preview === null || choice === null || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onMerge([first.id, partnerId], choice, preview.sides[choice.date]!.transaction.date);
    } catch (err) {
      setError(errorText(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label={t('ledger.dup.title')} className="dup-dialog">
      <DialogHead icon="merge" title={t('ledger.dup.title')} subtitle={t('ledger.dup.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}
      {partner === null && (
        <DuplicateSearch api={api} lookups={lookups} first={first} query={query} onQuery={setQuery} onPick={setPartner} onError={setError} />
      )}
      {partner !== null && preview !== null && choice !== null && (
        <div ref={step} className="dup-step" tabIndex={-1}>
          <DuplicateCompare preview={preview} choice={choice} lookups={lookups} disabled={busy} onChoice={setChoice} />
        </div>
      )}
      <div className="dup-actions">
        {second === null && partner !== null && (
          <button type="button" className="btn dup-back" disabled={busy} onClick={() => setPartner(null)}>{t('ledger.dup.back')}</button>
        )}
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        {partner !== null && preview !== null && preview.block === null && (
          <button type="button" className="btn primary" disabled={busy} onClick={() => void confirm()}>{t('ledger.dup.confirm')}</button>
        )}
      </div>
    </Modal>
  );
}
