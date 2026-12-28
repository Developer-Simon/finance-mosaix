import type { BalanceFix, FixBooking, FixKind } from '@mosaix/core/assistant';
import type { FixEntry } from '../api/assistant';
import { formatDate } from '../deposits/format';
import { t, type MessageKey } from '../i18n';
import { formatEuro, formatEuroSigned } from '../reports/format';

const KIND: Record<FixKind, MessageKey> = {
  duplicate: 'assistant.balance.fix.duplicate',
  edit: 'assistant.balance.fix.edit',
  separate: 'assistant.balance.fix.separate',
  missing: 'assistant.balance.fix.missing',
};

const FIELD: Record<NonNullable<BalanceFix['field']>, MessageKey> = {
  amount: 'assistant.balance.fix.field.amount',
  date: 'assistant.balance.fix.field.date',
  account: 'assistant.balance.fix.field.account',
};

const ORIGIN: Record<FixBooking['source'], MessageKey> = {
  statement: 'ledger.dup.origin.statement',
  excel: 'assistant.balance.origin.excel',
  manual: 'ledger.dup.origin.manual',
};

const BLOCK: Record<NonNullable<BalanceFix['block']>, MessageKey> = {
  correction: 'ledger.dup.block.correction',
  transfer_pair: 'ledger.dup.block.transfer_pair',
  linked: 'ledger.dup.block.linked',
  linked_deposit: 'ledger.dup.block.linked_deposit',
  deposit: 'ledger.dup.block.deposit',
};

function BookingRow({ booking }: { booking: FixBooking }) {
  return (
    <li>
      <span className="num">{formatDate(booking.date)}</span>
      <span>{booking.text}</span>
      <span className="num">{formatEuroSigned(booking.cents)}</span>
      <span className="hint">{booking.accountName}</span>
      <span className="hint">{t(ORIGIN[booking.source])}</span>
    </li>
  );
}

/** Vorschlag des Assistenten zu einer Buchung, mit Wirkung auf die Differenz. */
export function FixCard({ entry, busy, onOpen }: { entry: FixEntry; busy: boolean; onOpen(): void }) {
  const { fix } = entry;
  const showsMerge = fix.kind === 'duplicate' && fix.block === null;
  return (
    <section className="as-fix">
      <strong>{t(KIND[fix.kind])}</strong>
      {fix.field && <p className="hint">{t(FIELD[fix.field])}</p>}
      {fix.bookings.length > 0 && (
        <ul>{fix.bookings.map((booking) => <BookingRow key={booking.id} booking={booking} />)}</ul>
      )}
      {fix.missing && (
        <ul>
          <li>
            <span className="num">{formatDate(fix.missing.date)}</span>
            <span>{fix.missing.name}</span>
            <span className="num">{formatEuroSigned(fix.missing.cents)}</span>
            <span className="hint">{fix.missing.accountName}</span>
          </li>
        </ul>
      )}
      {fix.kind === 'missing' && <p className="hint">{t('assistant.balance.fix.missingHint')}</p>}
      {fix.afterCents !== null && (
        <p className="num">
          {t('assistant.balance.fix.effect', { before: formatEuro(fix.beforeCents), after: formatEuro(fix.afterCents) })}
        </p>
      )}
      {entry.stale ? (
        <p className="hint">{t('assistant.balance.fix.stale')}</p>
      ) : fix.block !== null ? (
        <p className="hint">{t(BLOCK[fix.block])}</p>
      ) : fix.kind === 'missing' ? null : (
        <button type="button" className="btn" disabled={busy} onClick={onOpen}>
          {t(showsMerge ? 'assistant.balance.fix.merge' : 'assistant.balance.fix.show')}
        </button>
      )}
      <span className="hint as-fix-source">{t('statements.source.assistant')}</span>
    </section>
  );
}
