import type { SplitBooking, SplitPart, SplitPreview } from '@mosaix/core';
import { type DepositForm, parseForm } from './formModel';

/** Eine Zeile im Dialog „Aufteilen“: eine Id für React und das Formular, wie getippt. */
export interface SplitRow {
  id: number;
  form: DepositForm;
}

/** Die Teile aus den Zeilen; null, solange eine Zeile unvollständig oder ungültig ist. Sparpläne gibt es hier nicht. */
export function partsOf(rows: readonly SplitRow[]): SplitPart[] | null {
  const parts: SplitPart[] = [];
  for (const row of rows) {
    if (row.form.kind === 'plan') return null;
    const parsed = parseForm(row.form, false);
    if (parsed === null || parsed.terms === null) return null;
    parts.push({ name: parsed.name, terms: parsed.terms });
  }
  return parts;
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
