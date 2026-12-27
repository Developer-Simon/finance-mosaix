import type { Db } from '../db/database';
import { InvalidAmountError, InvalidDepositError, NotFoundError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import type { LedgerOp } from '../ledger/types';
import { AmountParseError, parseAmountInput } from '../money';
import { getDeposit, nextDepositId } from './store';
import { openCentsOf } from './shares';
import type { DepositRole, DepositTerms } from './types';

/** Jede Funktion ist ein Undo-Schritt. Ein Änderungsversuch auf ein fehlendes Festgeld wirft, er legt nichts an. */

/** Legt ein Festgeld an und gibt seine Id zurück. */
export function createDeposit(db: Db, history: LedgerHistory, input: { name: string; terms: DepositTerms }): number {
  const id = nextDepositId(db);
  history.apply([{ type: 'saveDeposit', depositId: id, name: input.name, terms: input.terms, closedOn: null }]);
  return id;
}

/** Ein Schlusstag vor dem Vertragsbeginn ist ungültig. */
function assertClosedAfterStart(closedOn: string | null, terms: DepositTerms | null): void {
  if (closedOn !== null && terms !== null && closedOn < terms.start) {
    throw new InvalidDepositError('The closing date is before the start.');
  }
}

export function updateDeposit(
  db: Db, history: LedgerHistory, id: number, input: { name: string; terms: DepositTerms | null; closedOn: string | null },
): void {
  getDeposit(db, id);
  assertClosedAfterStart(input.closedOn, input.terms);
  history.apply([{ type: 'saveDeposit', depositId: id, name: input.name, terms: input.terms, closedOn: input.closedOn }]);
}

export function removeDeposit(db: Db, history: LedgerHistory, id: number): void {
  getDeposit(db, id);
  history.apply([{ type: 'deleteDeposit', depositId: id }]);
}

/** Setzt den Stand eines Festgelds im Monat. Leere Eingabe nimmt den Stand weg, der Excel-Wert bleibt. */
export function enterDepositStand(db: Db, history: LedgerHistory, id: number, month: string, input: string): void {
  const data = getDeposit(db, id);
  const text = input.trim();
  let value: { cents: number; expression: string | null } | null = null;
  if (text !== '') {
    try {
      const parsed = parseAmountInput(text);
      if (parsed.cents < 0) throw new InvalidAmountError('The amount must not be negative.');
      value = { cents: parsed.cents, expression: parsed.expression };
    } catch (err) {
      if (err instanceof AmountParseError) throw new InvalidAmountError(err.message);
      throw err;
    }
  }
  // Weicht der Wert vom gemerkten Excel-Wert ab, gilt die Art (etwa „Zinsen“) nicht mehr; sonst bleibt sie.
  const excel = data.stands.find((s) => s.month === month)?.excel ?? null;
  const changed = value !== null && (excel === null || excel.cents !== value.cents);
  history.apply([{
    type: 'setDepositStand', depositId: id, month, value, source: 'manual',
    ...(changed ? { kind: null } : {}),
  }]);
}

/** Ist die Buchung teilweise verteilt, bekommt dieses Festgeld den offenen Rest plus seinen eigenen Anteil, falls es schon einen hat. */
export function linkBooking(db: Db, history: LedgerHistory, id: number, transactionId: number, role: DepositRole): void {
  getDeposit(db, id);
  const stored = db.prepare('SELECT deposit_id, amount_cents FROM deposit_links WHERE transaction_id = ?')
    .all(transactionId) as { deposit_id: number; amount_cents: number | null }[];
  const partial = stored.some((l) => l.amount_cents !== null);
  let cents: number | undefined;
  if (partial) {
    const own = stored.find((l) => l.deposit_id === id)?.amount_cents ?? 0;
    const sum = openCentsOf(db, transactionId) + own;
    // Null lässt linkDeposit die Belegung melden, wenn nichts mehr frei ist.
    cents = sum !== 0 ? sum : undefined;
  }
  history.apply([{ type: 'linkDeposit', depositId: id, transactionId, role, ...(cents !== undefined ? { cents } : {}) }]);
}

/** Löst nur eine Buchung, die zu diesem Festgeld gehört. */
export function unlinkBooking(db: Db, history: LedgerHistory, id: number, transactionId: number): void {
  const data = getDeposit(db, id);
  if (!data.links.some((l) => l.transactionId === transactionId)) throw new NotFoundError('The booking is not linked to this deposit.');
  history.apply([{ type: 'unlinkDeposit', transactionId, depositId: id }]);
}

export interface VirtualOpeningInput {
  date: string; amount: string; accountId: number; text: string; incomeCategoryId: number; investCategoryId: number;
}

/**
 * Anlage mit Geld, das nie auf einem Konto ankommt (etwa direkt vom Gehalt): eine Einnahme und dagegen die Anlage
 * auf demselben Konto, sein Stand bleibt gleich. Die Anlage wird als Buchung des Festgelds verknüpft.
 */
export function bookVirtualOpening(db: Db, history: LedgerHistory, id: number, input: VirtualOpeningInput): void {
  if (getDeposit(db, id).links.some((l) => l.role === 'open')) {
    throw new InvalidDepositError('The deposit already has an opening booking.');
  }
  let cents: number;
  try {
    cents = parseAmountInput(input.amount).cents;
  } catch (err) {
    if (err instanceof AmountParseError) throw new InvalidAmountError(err.message);
    throw err;
  }
  if (cents <= 0) throw new InvalidAmountError('The amount must be positive.');
  const booking = (categoryId: number, amountCents: number): LedgerOp => ({
    type: 'create',
    input: { date: input.date, accountId: input.accountId, text: input.text, lines: [{ categoryId, amountCents }] },
  });
  history.apply([
    booking(input.incomeCategoryId, cents),
    booking(input.investCategoryId, -cents),
    { type: 'linkNewBooking', depositId: id, create: 1, role: 'open' },
  ]);
}
