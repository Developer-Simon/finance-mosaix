import type { SplitBooking, SplitPart, SplitPreview } from '@mosaix/core';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import { type DepositForm, parseForm } from './formModel';

/** Eine Zeile im Dialog „Aufteilen“: eine Id für React und das Formular, wie getippt. */
export interface SplitRow {
  id: number;
  form: DepositForm;
}

/** Die Teile aus den Zeilen; null, solange eine Zeile unvollständig oder ungültig ist. Sparpläne sind Teile wie Festgelder. */
export function partsOf(rows: readonly SplitRow[]): SplitPart[] | null {
  const parts: SplitPart[] = [];
  for (const row of rows) {
    const parsed = parseForm(row.form, false);
    if (parsed === null || parsed.terms === null) return null;
    parts.push({ name: parsed.name, terms: parsed.terms });
  }
  return parts;
}

/** Die erste Zeile ohne Zins, Beginn und Laufzeit ist kein Vertrag, sondern der Rest des bisherigen Festgelds. */
export function isRest(form: DepositForm): boolean {
  return form.kind !== 'plan' && [form.rate, form.start, form.months].every((field) => field.trim() === '');
}

/**
 * Verträge und Rest aus den Zeilen; null, solange eine Zeile unvollständig ist. Der Rest behält den alten Namen,
 * eine erste Zeile mit anderem Namen braucht deshalb Vertragsdaten.
 */
export function splitOf(rows: readonly SplitRow[], oldName: string): { parts: SplitPart[]; rest: boolean } | null {
  const [first, ...others] = rows;
  if (first === undefined) return null;
  const rest = isRest(first.form) && first.form.name.trim() === oldName;
  const parts = partsOf(rest ? others : rows);
  return parts === null ? null : { parts, rest };
}

/** Was nach den anderen Zeilen vom Stand für die erste bleibt; unfertige Beträge zählen nicht. */
export function remainderOf(standCents: number, others: readonly SplitRow[]): number {
  return others.reduce((left, row) => {
    try {
      return left - parseAmountInput(row.form.amount).cents;
    } catch {
      return left;
    }
  }, standCents);
}

/** Die Zeilen mit dem Rest auf dem Betrag einer Zeile; ein ungültiger Betrag bleibt stehen, damit er auffällt. */
export function withRest(rows: readonly SplitRow[], targetId: number, restCents: number): SplitRow[] {
  return rows.map((row) => {
    if (row.id !== targetId) return row;
    try {
      const typed = row.form.amount.trim() === '' ? 0 : parseAmountInput(row.form.amount).cents;
      return { ...row, form: { ...row.form, amount: formatCents(typed + restCents) } };
    } catch {
      return row;
    }
  });
}

/**
 * Darf der Dialog aufteilen? Mindestens zwei Ergebnisse, der Rest zählt mit, wenn er gewollt ist.
 * Bleibt ein Rest, muss er behalten werden. Kein Buchungsanteil darf fehlerhaft sein.
 */
export function canSplit(preview: SplitPreview | null, parts: SplitPart[] | null, keepRest: boolean): boolean {
  if (preview === null || parts === null) return false;
  const restKept = keepRest && preview.restCents > 0;
  if (parts.length + (restKept ? 1 : 0) < 2) return false;
  if (preview.restCents > 0 && !keepRest) return false;
  return !preview.bookings.some(shareError);
}

/**
 * Ist die Verteilung einer Buchung ungültig? Ein Bruchteil, ein falsches Vorzeichen oder mehr als die Buchung
 * ergeben einen Fehler. Null-Anteile zählen als „nicht verknüpfen“.
 */
export function shareError(booking: SplitBooking): boolean {
  if (booking.shares.some((share) => !Number.isInteger(share))) return true;
  const sign = Math.sign(booking.cents);
  if (booking.shares.some((share) => share !== 0 && Math.sign(share) !== sign)) return true;
  const total = booking.shares.reduce((sum, share) => sum + share, 0);
  return Math.abs(total) > Math.abs(booking.cents);
}
