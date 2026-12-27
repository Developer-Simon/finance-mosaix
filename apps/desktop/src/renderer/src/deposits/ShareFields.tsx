import type { BookingShare, DepositRole } from '@mosaix/core';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import { t } from '../i18n';
import { formatEuro } from '../reports/format';

/** Ein Betragsfeld je Festgeld: Name sichtbar als Beschriftung, Eingabe als Text. */
export interface ShareRow {
  depositId: number;
  name: string;
  role: DepositRole;
  text: string;
}

/** Anteil aus der Eingabe in Cent; 0 für leer, NaN, wenn die Eingabe kein Betrag ist. */
export function parseShare(text: string): number {
  if (text.trim() === '') return 0;
  try {
    return parseAmountInput(text).cents;
  } catch {
    return Number.NaN;
  }
}

/** Anzeige eines Anteils im Feld: leer für 0, sonst als Betrag. */
export const shareText = (cents: number): string => (cents === 0 ? '' : formatCents(cents));

/**
 * Die Anteile, die `shareBooking` bekommt: Eingaben (ohne leere) und `kept`, die Anteile anderer Festgelder.
 * `ok` verlangt gültige Beträge im Vorzeichen der Buchung und keine Summe über den Buchungsbetrag.
 */
export function planShares(rows: ShareRow[], kept: readonly BookingShare[], totalCents: number): { shares: BookingShare[]; open: number; ok: boolean } {
  const typed = rows.map((r) => ({ depositId: r.depositId, role: r.role, cents: parseShare(r.text) }));
  const valid = typed.every((s) => !Number.isNaN(s.cents));
  const shares = [...typed.filter((s) => s.cents !== 0), ...kept];
  const sum = shares.reduce((acc, s) => acc + s.cents, 0);
  const sameSign = shares.every((s) => Math.sign(s.cents) === Math.sign(totalCents));
  return {
    shares,
    open: totalCents - sum,
    ok: valid && sameSign && Math.abs(sum) <= Math.abs(totalCents),
  };
}

export interface ShareFieldsProps {
  rows: ShareRow[];
  /** Der offene Rest nach den Eingaben. */
  open: number;
  onChange(depositId: number, text: string): void;
}

/** Betragsfelder je Festgeld mit dem offenen Rest darunter. */
export function ShareFields({ rows, open, onChange }: ShareFieldsProps) {
  return (
    <div className="wide dep-share">
      {rows.map((r) => (
        <label key={r.depositId} className="dep-share-field">
          <span>{r.name}</span>
          <input
            type="text"
            inputMode="decimal"
            value={r.text}
            onChange={(e) => onChange(r.depositId, e.target.value)}
          />
        </label>
      ))}
      <p className="dep-sub">{t('deposits.share.open', { value: formatEuro(open) })}</p>
    </div>
  );
}
