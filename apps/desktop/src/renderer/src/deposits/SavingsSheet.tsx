import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { InterestBooking, InterestMark, SavingsDetail } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { formatDate, formatDayMonth, formatRate, formatRateInput, monthLabel, parseRateMilli } from './format';
import { InterestDialog } from './InterestDialog';
import { useDetail } from './useDetail';
import { useSheet } from './useSheet';

export interface SavingsSheetProps {
  /** Die gewählte Tagesgeld-Konto-Id (Bankkonto); null, wenn das Blatt zu ist. */
  selected: number | null;
  api: DepositsApi;
  /** Der angezeigte Monat. */
  month: string;
  /** Zählt nach jedem Schritt hoch; die Einzelheiten werden dann neu geholt. */
  revision: number;
  onClose(): void;
  /** Öffnet den Dialog „Konten“. */
  onAccounts(): void;
  /** Führt einen Schritt aus und meldet ihn; wirft bei Ablehnung. */
  commit(step: () => Promise<unknown>, text?: string): Promise<void>;
  /** Das Konto ist jetzt ein Festgeld; das Blatt wechselt dorthin. */
  onConverted(depositId: number): void;
}

/** Ein Tagesgeldkonto im Seitenblatt: Stand, Zinssatz, Zinsen und Gutschriften; umwandelbar in ein Festgeld. */
export function SavingsSheet({ selected, api, month, revision, onClose, onAccounts, commit, onConverted }: SavingsSheetProps) {
  useLocale();
  const { id, open, asideRef, dismiss } = useSheet(selected, onClose);

  const detail = useDetail<SavingsDetail | null>(
    () => (id === null
      ? Promise.resolve(null)
      : api.savings(id, month).catch((err: unknown) => {
        // Das Konto gibt es nicht mehr (etwa nach einem Wechsel des Buchs): das Blatt schließt still.
        if ((err as { code?: unknown } | null)?.code === 'not_found') onClose();
        throw err;
      })),
    [id, month, revision],
    id,
  );

  const d = detail.data;
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    setFailure(null);
  }, [month, selected]);
  const busy = useRef(false);

  const toDeposit = async () => {
    if (busy.current || id === null) return;
    busy.current = true;
    setFailure(null);
    let depositId: number | null = null;
    try {
      await commit(async () => {
        depositId = (await api.toDeposit(id)).id;
      }, t('deposits.toast.toDeposit'));
      if (depositId !== null) onConverted(depositId);
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      busy.current = false;
    }
  };
  // Zinszuordnung: Gutschrift als „kein Zins“, Ausschluss aufheben, oder eine andere Buchung zuordnen.
  const [assigning, setAssigning] = useState(false);
  // Zählt die Öffnungen: jedes Öffnen beginnt mit leerer Suche, beim Schließen bleibt der Inhalt stehen.
  const [dialogSeq, setDialogSeq] = useState(0);
  const openAssign = () => {
    setDialogSeq((n) => n + 1);
    setAssigning(true);
  };
  const setMark = async (transactionId: number, value: InterestMark, text: string) => {
    setFailure(null);
    try {
      await commit(() => api.setInterest(transactionId, value), text);
    } catch (err) {
      setFailure(errorText(err));
    }
  };
  const year = month.slice(0, 4);
  // Für die Zeitleiste zählen das laufende und das folgende Jahr: der am 1. Januar gültige Satz und alles danach.
  const newYear = `${year}-01-01`;
  const startChange = d?.rateChanges.filter((c) => c.from <= newYear).at(-1);
  const laterChanges = d?.rateChanges.filter((c) => c.from > newYear && c.from <= `${Number(year) + 1}-12-31`) ?? [];

  // „Nicht jetzt“ gilt für genau diesen Vorschlag und bleibt gemerkt.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const suggestion = d?.rateSuggestion ?? null;
  const suggestionKey = d && suggestion ? `mosaix.rateHint.${d.bankAccountId}.${suggestion.from}.${suggestion.rateMilli}` : null;
  const showSuggestion = suggestionKey !== null && dismissed !== suggestionKey && readFlag(suggestionKey) === null;

  const acceptRate = async (rateMilli: number) => {
    if (!d || !suggestion || id === null) return;
    setFailure(null);
    const next = [...d.rateChanges.filter((c) => c.from !== suggestion.from), { from: suggestion.from, rateMilli }]
      .sort((a, b) => (a.from < b.from ? -1 : 1));
    try {
      // Ohne Meldung mit „Rückgängig“: Zinsänderungen stehen nicht im Verlauf.
      await commit(() => api.setRateChanges(id, next));
    } catch (err) {
      setFailure(errorText(err));
    }
  };
  const shownError = open ? failure ?? detail.error : null;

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
            <h2 title={d?.name ?? undefined}>{d?.name ?? ''}</h2>
            <span className="dep-sub">{d === null ? monthLabel(month) : `${t(`balances.kind.${d.kind}`)} · ${monthLabel(month)}`}</span>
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
          {d !== null && (
            <>
              <div className="dep-sheet-stand num">{d.standCents === null ? '–' : formatEuro(d.standCents)}</div>
              <section className="dep-sheet-sec">
                <dl className="dep-facts num">
                  <dt>{t('deposits.availability')}</dt>
                  <dd>{t('deposits.anytime')}</dd>
                  <dt>{t('deposits.rate')}</dt>
                  <dd>{d.rateMilli === null ? '–' : t('deposits.rateVariable', { rate: formatRate(d.rateMilli) })}</dd>
                  <dt>{t('deposits.interestYear', { year })}</dt>
                  <dd>{d.interestGap !== null ? t('deposits.gap') : formatEuro(d.receivedCents ?? 0)}</dd>
                </dl>
                {d.interestGap !== null && <p className="dep-sub">{t(`deposits.gap.${d.interestGap}`)}</p>}
              {suggestion !== null && showSuggestion && (
                <RateHint
                  key={suggestionKey}
                  suggestion={suggestion}
                  currentMilli={d.rateMilli}
                  onAccept={(rateMilli) => void acceptRate(rateMilli)}
                  onDismiss={() => {
                    writeFlag(suggestionKey!);
                    setDismissed(suggestionKey);
                  }}
                />
              )}
              </section>

              <section className="dep-sheet-sec">
                <div className="dep-sheet-sechead">
                  <h3>{t('deposits.credits')}</h3>
                  <button type="button" className="btn with-icon" onClick={openAssign}>
                    <Icon name="plus" />{t('deposits.interest.assign')}
                  </button>
                </div>
                {d.interestGap === null && d.interest.length === 0 && <p className="dep-sub">{t('deposits.noCredits')}</p>}
                {d.interestGap === null && d.interest.map((z) => (
                  <div key={z.month} className="dep-month">
                    {/* Bei nur einer Buchung wäre die Summe eine Wiederholung. */}
                    {z.bookings.length !== 1 && (
                      <div className="dep-month-head">
                        <span>{monthLabel(z.month)}</span>
                        <span className="num">{formatEuro(z.cents)}</span>
                      </div>
                    )}
                    {z.bookings.map((b) => (
                      <BookingRow
                        key={b.transactionId}
                        booking={b}
                        icon="close"
                        action={t('deposits.interest.none')}
                        onAction={() => void setMark(b.transactionId, 'none', t('deposits.interest.toast.none'))}
                      />
                    ))}
                  </div>
                ))}
              </section>

              {d.excluded.length > 0 && (
                <section className="dep-sheet-sec">
                  <h3>{t('deposits.interest.excluded')}</h3>
                  <div className="dep-month dep-excluded">
                    {d.excluded.map((b) => (
                      <BookingRow
                        key={b.transactionId}
                        booking={b}
                        icon="undo"
                        action={t('deposits.interest.auto')}
                        onAction={() => void setMark(b.transactionId, null, t('deposits.interest.toast.auto'))}
                      />
                    ))}
                  </div>
                </section>
              )}

              {d.rateChanges.length > 0 && (
                <section className="dep-sheet-sec">
                  <h3>{t('deposits.interest.rateHistory')}</h3>
                  <dl className="dep-facts dep-rates num">
                  {startChange === undefined && d.baseRateMilli !== null && (
                    <>
                      <dt>{t('deposits.interest.start')}</dt>
                      <dd>{formatRate(d.baseRateMilli)}</dd>
                    </>
                  )}
                  {(startChange === undefined ? laterChanges : [startChange, ...laterChanges]).map((c) => (
                    <Fragment key={c.from}>
                      <dt>{t('deposits.interest.from', { date: formatDate(c.from) })}</dt>
                      <dd>{formatRate(c.rateMilli)}</dd>
                    </Fragment>
                  ))}
                </dl>
                </section>
              )}

              <section className="dep-sheet-sec dep-sheet-manage">
                <p className="dep-sub">{t('deposits.savingsNote')}</p>
                <div className="dep-actions-row">
                  <button type="button" className="btn with-icon" onClick={onAccounts}><Icon name="bank" />{t('deposits.accounts')}</button>
                  {d.kind === 'savings' && <button type="button" className="btn with-icon" onClick={() => void toDeposit()}><Icon name="lock" />{t('deposits.toDeposit')}</button>}
                </div>
                {d.kind === 'savings' && <p className="dep-sub">{t('deposits.toDepositNote')}</p>}
              </section>
            </>
          )}
        </div>

      </aside>

      {/* Neben dem Blatt: transform und backdrop-filter des Blatts würden den Dialog sonst darin einsperren. */}
      {id !== null && (
        <InterestDialog
          key={dialogSeq}
          open={open && assigning}
          api={api}
          bankAccountId={id}
          onClose={() => setAssigning(false)}
          onPick={(candidate) => commit(() => api.setInterest(candidate.transactionId, id), t('deposits.interest.toast.assigned'))}
        />
      )}
    </>
  );
}

/** Hinweis bei abweichenden Zinsen: der vorgeschlagene Satz steht im Feld und lässt sich überschreiben. */
function RateHint({ suggestion, currentMilli, onAccept, onDismiss }: {
  suggestion: NonNullable<SavingsDetail['rateSuggestion']>;
  currentMilli: number | null;
  onAccept(rateMilli: number): void;
  onDismiss(): void;
}) {
  const rateId = useId();
  const [rate, setRate] = useState(() => formatRateInput(suggestion.rateMilli));
  const rateMilli = parseRateMilli(rate);
  return (
    <form
      className="dep-rate-hint"
      aria-label={t('deposits.rateHint.title')}
      onSubmit={(e) => {
        e.preventDefault();
        if (rateMilli !== null) onAccept(rateMilli);
      }}
    >
      <h3>{t('deposits.rateHint.title')}</h3>
      <p>
        {currentMilli === null
          ? t('deposits.rateHint.textNone', { n: String(suggestion.payments) })
          : t('deposits.rateHint.text', { n: String(suggestion.payments), rate: formatRate(currentMilli) })}
      </p>
      <div className="dep-rate-row">
        <label htmlFor={rateId}>{t('deposits.rateHint.field', { date: formatDate(suggestion.from) })}</label>
        <span className="dep-rate-input">
          <input
            id={rateId}
            className="num"
            inputMode="decimal"
            autoComplete="off"
            value={rate}
            aria-invalid={rateMilli === null}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setRate(e.target.value)}
          />
          <span aria-hidden="true">%</span>
        </span>
      </div>
      <div className="dep-rate-actions">
        <button type="button" className="btn ghost" onClick={onDismiss}>{t('deposits.rateHint.dismiss')}</button>
        <button type="submit" className="btn primary" disabled={rateMilli === null}>{t('deposits.rateHint.accept')}</button>
      </div>
    </form>
  );
}

function readFlag(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeFlag(key: string): void {
  try {
    globalThis.localStorage?.setItem(key, '1');
  } catch {
    // Ohne Speicher gilt „Nicht jetzt“ nur, solange das Blatt lebt.
  }
}

/** Eine Buchung im Blatt: Text mit Datum, Betrag und genau ein leiser Knopf. */
function BookingRow({ booking, icon, action, onAction }: {
  booking: InterestBooking;
  icon: 'close' | 'undo';
  action: string;
  onAction(): void;
}) {
  return (
    <div className="dep-booking">
      <span className="dep-booking-date num">{formatDayMonth(booking.date)}</span>
      <span className="dep-booking-line" title={booking.text}>{booking.text}</span>
      <span className="num">{formatEuro(booking.cents)}</span>
      <button type="button" className="btn ghost icon-only" aria-label={action} title={action} onClick={onAction}>
        <Icon name={icon} />
      </button>
    </div>
  );
}
