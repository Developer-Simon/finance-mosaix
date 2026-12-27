import { useRef } from 'react';
import type { DepositBooking, DepositRole, LinkCandidate, LinkSuggestion } from '@mosaix/core';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { formatDate } from './format';

export interface DepositBookingsProps {
  /** Verknüpfte Buchungen, nach Datum absteigend. */
  bookings: DepositBooking[];
  /** Vorschläge je Rolle; jeder Kandidat hat einen eigenen Knopf. */
  suggestions: LinkSuggestion[];
  /** Kontonamen nach Konto-Id, einmal je Bildschirm geladen. */
  accountNames: ReadonlyMap<number, string>;
  onLink(candidate: LinkCandidate, role: DepositRole): void;
  /** Öffnet den Dialog „Buchung verknüpfen“ (ohne Vorschlag über den Knopf unten, sonst über „Andere wählen …“). */
  onOther(): void;
  onUnlink(transactionId: number): void;
  /** Öffnet den Dialog für eine Anlage, die nie auf einem Konto ankommt. */
  onVirtual(): void;
}

/** Buchungen eines Festgelds: Vorschläge zum Verknüpfen oben, verknüpfte Buchungen darunter. */
export function DepositBookings({ bookings, suggestions, accountNames, onLink, onOther, onUnlink, onVirtual }: DepositBookingsProps) {
  // Nur was nach dem Öffnen dazukommt, blendet ein; der Aufrufer setzt je Festgeld einen neuen `key`.
  const initial = useRef(new Set(bookings.map((b) => b.transactionId)));
  const accountOf = (id: number) => accountNames.get(id) ?? '';
  const hasOpening = bookings.some((b) => b.role === 'open');

  return (
    <>
      <h3>{t('deposits.bookings')}</h3>
      {suggestions.map((s) => (
        <section key={s.role} className="dep-suggest">
          <p><b>{t(`deposits.fits.${s.role}`)}</b></p>
          {s.candidates.map((c) => (
            <div key={c.transactionId} className="dep-suggest-item">
              <div className="dep-between">
                <span>
                  {c.text}
                  <br />
                  <span className="dep-sub">{`${formatDate(c.date)} · ${accountOf(c.accountId)}`}</span>
                </span>
                <b className="num">{formatEuro(c.cents)}</b>
              </div>
              <button type="button" className="btn primary with-icon" onClick={() => onLink(c, s.role)}>
                <Icon name="link" />{t('deposits.link')}
              </button>
            </div>
          ))}
          <button type="button" className="btn" onClick={onOther}>{t('deposits.other')}</button>
        </section>
      ))}
      {bookings.map((b) => (
        <div key={b.transactionId} className={`dep-li${initial.current.has(b.transactionId) ? '' : ' dep-li-new'}`}>
          <span>
            {b.text}
            <br />
            <span className="dep-sub">{`${formatDate(b.date)} · ${accountOf(b.accountId)} · ${t(`deposits.role.${b.role}`)}`}</span>
          </span>
          <b className="num">{formatEuro(b.cents)}</b>
          <button type="button" className="btn" onClick={() => onUnlink(b.transactionId)}>{t('deposits.unlink')}</button>
        </div>
      ))}
      {!hasOpening && (
        <div className="dep-li"><span className="dep-sub">{t('deposits.noOpening')}</span></div>
      )}
      {/* Beide Wege zu einer Buchung stehen nebeneinander: eine vorhandene verknüpfen oder eine virtuelle anlegen. */}
      <div className="dep-actions-row">
        {suggestions.length === 0 && (
          <button type="button" className="btn with-icon" onClick={onOther}>
            <Icon name="link" />{t('deposits.pick')}
          </button>
        )}
        {!hasOpening && (
          <button type="button" className="btn with-icon" onClick={onVirtual}>
            <Icon name="plus" />{t('deposits.virtual.open')}
          </button>
        )}
      </div>
    </>
  );
}
