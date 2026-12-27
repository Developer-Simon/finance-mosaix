import { useEffect, useRef, useState } from 'react';
import type { Deposit, DepositDetail } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { DepositsApi } from '../api/deposits';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { usePresence } from '../ui/motion';
import { CloseDialog } from './CloseDialog';
import { DepositFacts } from './DepositFacts';
import { DepositStands } from './DepositStands';
import { monthLabel } from './format';
import { type DepositForm, emptyForm, nextName } from './formModel';
import { useDetail } from './useDetail';

/** Seitenblatt: 320 ms rein, 260 ms raus; bei reduzierter Bewegung nur eine Überblendung. */
const EXIT_MS = 260;
const REDUCED_EXIT_MS = 180;

export interface DepositSheetProps {
  /** Die gewählte Festgeld-Id; null, wenn das Blatt zu ist. */
  selected: number | null;
  api: DepositsApi;
  /** Der angezeigte Monat. */
  month: string;
  /** Heute als „YYYY-MM-DD“, vom Bericht. */
  today: string;
  /** Zählt nach jedem Schritt hoch; die Einzelheiten werden dann neu geholt. */
  revision: number;
  /** Namen aller Festgelder im Bericht, für „Name 2“ beim Neuanlegen. */
  names: readonly string[];
  onClose(): void;
  /** Führt einen Schritt aus und meldet ihn; wirft bei Ablehnung. */
  commit(step: () => Promise<unknown>, text?: string): Promise<void>;
  onEdit(deposit: Deposit): void;
  onRenew(initial: DepositForm): void;
}

/** Ein Festgeld im Seitenblatt: Vertrag, Ende, Stände und Löschen. Dialoge liegen außerhalb der Leiste. */
export function DepositSheet({ selected, api, month, today, revision, names, onClose, commit, onEdit, onRenew }: DepositSheetProps) {
  useLocale();
  const open = selected !== null;
  // Der Inhalt bleibt beim Schließen stehen, bis die Ausblend-Zeit um ist.
  const present = usePresence(open, EXIT_MS, REDUCED_EXIT_MS);
  const [kept, setKept] = useState<number | null>(selected);
  if (selected !== null && selected !== kept) setKept(selected);
  const id = selected ?? (present ? kept : null);

  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);

  const detail = useDetail<DepositDetail | null>(
    () => (id === null
      ? Promise.resolve(null)
      : api.detail(id, month).catch((err: unknown) => {
        // Die Festgeld-Id gibt es nicht mehr (etwa nach Rückgängig): das Blatt schließt still.
        if ((err as { code?: unknown } | null)?.code === 'not_found') onClose();
        throw err;
      })),
    [id, month, revision],
  );

  // Beim Öffnen geht der Fokus auf „Schließen“; der Auslöser (die Zeile) merkt sich der Fokus davor.
  useEffect(() => {
    if (!open) return;
    trigger.current = document.activeElement as HTMLElement | null;
    asideRef.current?.querySelector<HTMLElement>('.dep-sheet-close')?.focus();
  }, [open]);

  const dismiss = () => {
    onClose();
    trigger.current?.focus();
  };

  // Escape schließt das Blatt, außer ein Dialog ist offen oder ein Feld hat das Ereignis schon genutzt.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.modal-scrim') !== null) return;
      onClose();
      trigger.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  /** Führt einen Schritt aus; Fehler stehen oben im Blatt. */
  const run = async (step: () => Promise<unknown>, text?: string): Promise<boolean> => {
    setError(null);
    try {
      await commit(step, text);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };

  const d = detail.data;
  const deposit = d?.deposit;
  const repayments = d === null || d === undefined ? [] : d.bookings.filter((b) => b.role === 'repayment');
  const repaid = repayments.length > 0;
  const repaidCents = repayments.reduce((sum, b) => sum + b.cents, 0);
  const endDate = d?.closeDate ?? repayments.reduce<string | null>((latest, b) => (latest === null || b.date > latest ? b.date : latest), null);
  const closedOn = deposit?.closedOn ?? null;
  const shownError = error ?? (open ? detail.error : null);

  const update = (closedOn: string | null, text: string) => {
    if (deposit === undefined) return;
    void run(() => api.update(deposit.id, { name: deposit.name, terms: deposit.terms, closedOn }), text);
  };

  const renew = () => {
    if (deposit === undefined) return;
    onRenew({
      ...emptyForm(today),
      name: nextName(deposit.name, names),
      amount: formatCents(repaidCents),
      start: endDate ?? today,
    });
  };

  const remove = async () => {
    if (deposit === undefined) return;
    if (await run(() => api.remove(deposit.id), t('deposits.toast.deleted'))) onClose();
  };

  return (
    <>
      <aside
        ref={asideRef}
        className={`dep-sheet${open ? ' on' : ''}`}
        aria-label={t('deposits.sheet')}
        {...(open ? {} : ({ inert: '' } as object))}
      >
        <header className="dep-sheet-head">
          <div className="dep-sheet-title">
            <h2>{deposit?.name ?? ''}</h2>
            <span className="dep-sub">{`${t('deposits.fixed')} · ${monthLabel(month)}`}</span>
          </div>
          <button
            type="button"
            className="btn ghost icon-only dep-sheet-close"
            aria-label={t('deposits.close')}
            title={t('deposits.close')}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="dep-sheet-body">
          {shownError !== null && <p className="dep-alert" role="alert">{shownError}</p>}
          {d !== null && deposit !== undefined && (
            <>
              <div className="dep-sheet-stand num">{formatEuro(d.stand.cents)}</div>
              <div className="dep-sheet-pills">
                {repaid && <span className="dep-pill dep-pill-ok"><Icon name="check" />{t('deposits.repaid')}</span>}
                {!repaid && closedOn !== null && <span className="dep-pill">{t('deposits.ended')}</span>}
                {!repaid && closedOn === null && d.due && <span className="dep-pill dep-pill-warn">{t('deposits.due')}</span>}
              </div>

              <section className="dep-sheet-sec">
                {deposit.terms !== null ? (
                  <>
                    <div className="dep-sheet-sechead">
                      <h3>{t('deposits.contract')}</h3>
                      <button type="button" className="btn" onClick={() => onEdit(deposit)}>{t('deposits.edit')}</button>
                    </div>
                    <DepositFacts
                      terms={deposit.terms}
                      maturity={d.maturity}
                      today={today}
                      totalInterestCents={d.totalInterestCents}
                    />
                  </>
                ) : (
                  <button type="button" className="btn primary" onClick={() => onEdit(deposit)}>{t('deposits.addTerms')}</button>
                )}
              </section>

              {/* Buchungen: der Platz für die Buchungsliste; sie folgt mit der Verknüpfung. */}
              <div className="dep-bookings-slot" data-slot="bookings" />

              <section className="dep-sheet-sec">
                <DepositStands
                  months={d.months}
                  onSave={(m, input) => commit(
                    () => api.setStand(deposit.id, m, input),
                    input.trim() === '' ? t('deposits.toast.computed') : t('deposits.toast.stand'),
                  )}
                />
              </section>

              <section className="dep-sheet-sec dep-sheet-end">
                {repaid && (
                  <button type="button" className="btn with-icon" onClick={renew}>
                    <Icon name="plus" />{t('deposits.renew')}
                  </button>
                )}
                {!repaid && closedOn === null && (
                  <button type="button" className="btn" onClick={() => setEnding(true)}>{t('deposits.markEnded')}</button>
                )}
                {closedOn !== null && (
                  <button type="button" className="btn" onClick={() => update(null, t('deposits.toast.reopened'))}>{t('deposits.reopen')}</button>
                )}
              </section>

              <section className="dep-sheet-sec dep-sheet-delete">
                <button type="button" className="btn" onClick={() => void remove()}>{t('deposits.delete')}</button>
                <p className="dep-sub">{t('deposits.deleteNote')}</p>
              </section>
            </>
          )}
        </div>
      </aside>

      {ending && d !== null && deposit !== undefined && (
        <CloseDialog
          defaultDate={d.maturity !== null && d.maturity <= today ? d.maturity : today}
          onClose={() => setEnding(false)}
          onSave={async (date) => {
            await commit(
              () => api.update(deposit.id, { name: deposit.name, terms: deposit.terms, closedOn: date }),
              t('deposits.toast.ended'),
            );
            setEnding(false);
          }}
        />
      )}
    </>
  );
}
