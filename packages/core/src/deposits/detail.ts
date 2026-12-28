import type { Db } from '../db/database';
import { listBankAccounts, type BankAccount, type BankAccountKind, type RateChange } from '../balances/bankAccounts';
import { suggestRate, type RateSuggestion } from './rateCheck';
import { interestBookings, ownsAccount, type InterestBooking } from './interest';
import { NotFoundError } from '../errors';
import { AmountParseError, parseAmountInput } from '../money';
import { addMonths, closeDateOf, creditsOf, isDue, maturityOf, monthOf, standAt } from './calc';
import { getDeposit, listDeposits } from './store';
import { savingsAccounts } from './savings';
import { suggestLinks } from './suggest';
import type { LinkCandidate, LinkSuggestion } from './suggest';
import { OPEN_CENTS_SQL, sharesExceed, sharesOf } from './shares';
import type { Deposit, DepositRole, StandAt } from './types';

/** cents ist der Teilbetrag dieses Festgelds, totalCents der Betrag der ganzen Buchung; check: die Teile passen nicht mehr zur Buchung. */
export interface DepositBooking { transactionId: number; role: DepositRole; date: string; text: string; accountId: number; cents: number; totalCents: number; check: boolean }

export interface DepositDetail {
  deposit: Deposit;
  month: string;
  maturity: string | null;
  closeDate: string | null;
  due: boolean;
  /** Summe aller Gutschriften nach Vertrag, vor Steuern; null ohne Vertragsdaten. */
  totalInterestCents: number | null;
  stand: StandAt;
  /** Höchstens sechs Monate bis `month`, neueste zuerst. */
  months: { month: string; stand: StandAt; editable: boolean }[];
  /** Nach Datum absteigend. */
  bookings: DepositBooking[];
  suggestions: LinkSuggestion[];
}

export interface SavingsDetail {
  bankAccountId: number;
  name: string;
  /** Art des Bankkontos; Tagesgeld zählt Zinsen anders als andere verzinste Konten. */
  kind: BankAccountKind;
  month: string;
  rateMilli: number | null;
  /** Satz vor der ersten Änderung. */
  baseRateMilli: number | null;
  rateChanges: RateChange[];
  /** Gesetzt, wenn die Gutschriften dauerhaft zu einem anderen Satz passen. */
  rateSuggestion: RateSuggestion | null;
  standCents: number | null;
  /** Januar bis month. */
  receivedCents: number | null;
  /** Gutschriften des Jahres bis month, neueste zuerst. Leer, wenn interestGap gesetzt ist. */
  interest: { month: string; cents: number; bookings: InterestBooking[] }[];
  /** Von Hand als „kein Zins“ markierte Buchungen des Jahres bis month. */
  excluded: InterestBooking[];
  /** Warum sich Zinsen nicht zuordnen lassen. */
  interestGap: 'no_account' | 'shared' | null;
}

const MAX_CANDIDATES = 50;
const SIX_MONTHS = 6;
const CHECK_MONTHS = 24;

interface BookingRow { id: number; date: string; text: string; note: string; account_id: number; is_correction: number; cents: number; open_cents: number }

/** Alle Buchungen mit Betrag (Summe der Teilzeilen) und offenem Rest. */
function allBookings(db: Db): BookingRow[] {
  return db.prepare(
    `SELECT t.id, t.date, t.text, t.note, t.account_id, t.is_correction,
            COALESCE(SUM(l.amount_cents), 0) AS cents,
            ${OPEN_CENTS_SQL} AS open_cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      GROUP BY t.id`,
  ).all() as BookingRow[];
}

/** Die letzten sechs Monate bis `month` (neueste zuerst), ab dem Vertragsbeginn. */
function monthsUpTo(month: string, startMonth: string | null): string[] {
  const months = Array.from({ length: SIX_MONTHS }, (_, i) => monthOf(addMonths(`${month}-01`, -i)));
  return months.filter((m) => startMonth === null || m >= startMonth);
}

/** Ein Festgeld mit Stand, Fälligkeit, Buchungen und Vorschlägen für einen Monat. */
export function depositDetail(db: Db, depositId: number, month: string, today: string): DepositDetail {
  const data = getDeposit(db, depositId);
  const { terms } = data.deposit;
  const closeDate = closeDateOf(data);
  const closeMonth = closeDate === null ? null : monthOf(closeDate);

  const bookings = data.links.map((link): DepositBooking => {
    const tx = db.prepare(
      `SELECT text, account_id, (SELECT COALESCE(SUM(amount_cents), 0) FROM transaction_lines WHERE transaction_id = ?) AS total
         FROM transactions WHERE id = ?`,
    ).get(link.transactionId, link.transactionId) as { text: string; account_id: number; total: number };
    return {
      transactionId: link.transactionId, role: link.role, date: link.date,
      text: tx.text, accountId: tx.account_id, cents: link.cents, totalCents: tx.total,
      check: sharesExceed(db, link.transactionId),
    };
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.transactionId - a.transactionId));

  return {
    deposit: data.deposit,
    month,
    maturity: terms === null ? null : maturityOf(terms),
    closeDate,
    due: isDue(data, today),
    totalInterestCents: terms === null || maturityOf(terms) === null ? null : creditsOf(terms).reduce((sum, c) => sum + c.cents, 0),
    stand: standAt(data, month),
    months: monthsUpTo(month, terms === null ? null : monthOf(terms.start)).map((m) => ({
      month: m,
      stand: standAt(data, m),
      editable: closeMonth === null || m < closeMonth,
    })),
    bookings,
    suggestions: suggestLinks(db, depositId),
  };
}

/** Sucht Buchungen mit offenem Rest (ohne Korrekturen) nach Text, Notiz oder Betrag, neueste zuerst. */
export function searchLinkCandidates(db: Db, q: string): LinkCandidate[] {
  const needle = q.trim().toLowerCase();
  let amount: number | null = null;
  if (needle !== '') {
    try {
      amount = Math.abs(parseAmountInput(q.trim()).cents);
    } catch (err) {
      if (!(err instanceof AmountParseError)) throw err;
    }
  }
  return allBookings(db)
    // Ein offener Rest mit anderem Vorzeichen als die Buchung entsteht, wenn die Buchung kleiner wurde als ihre Anteile.
    .filter((r) => r.open_cents !== 0 && Math.sign(r.open_cents) === Math.sign(r.cents) && r.is_correction === 0)
    .filter((r) => needle === ''
      || r.text.toLowerCase().includes(needle)
      || r.note.toLowerCase().includes(needle)
      || (amount !== null && (Math.abs(r.cents) === amount || Math.abs(r.open_cents) === amount)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id))
    .slice(0, MAX_CANDIDATES)
    .map((r) => ({
      transactionId: r.id, date: r.date, text: r.text, accountId: r.account_id, cents: r.cents,
      openCents: r.open_cents, shares: sharesOf(db, r.id),
    }));
}

/** Anzahl der fälligen Festgelder ohne Rückzahlung. */
export function dueCount(db: Db, today: string): number {
  return listDeposits(db).filter((data) => isDue(data, today)).length;
}

/** Gegenprüfung des Zinssatzes über das laufende und das vorige Jahr. */
function rateCheck(db: Db, bank: BankAccount, payments: InterestBooking[], month: string): RateSuggestion | null {
  const months = Array.from({ length: CHECK_MONTHS }, (_, i) => monthOf(addMonths(`${month}-01`, -i)));
  const account = savingsAccounts(db, months).find((a) => a.bankAccountId === bank.id);
  return account ? suggestRate({ month, payments, stands: account.stands, rate: bank }) : null;
}

/** Tagesgeldkonto mit Stand und Zinsen von Januar bis `month`. */
export function savingsDetail(db: Db, bankAccountId: number, month: string): SavingsDetail {
  const year = month.slice(0, 4);
  const yearMonths = Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const account = savingsAccounts(db, yearMonths).find((a) => a.bankAccountId === bankAccountId);
  if (!account) throw new NotFoundError('The savings account was not found.');

  const banks = listBankAccounts(db);
  const bank = banks.find((b) => b.id === bankAccountId)!;
  const bookings = interestBookings(db, bank, ownsAccount(banks, bank));
  const inRange = (b: InterestBooking) => b.date.slice(0, 4) === year && b.date.slice(0, 7) <= month;
  const interestGap = account.interest !== null ? null : bank.accountId === null ? 'no_account' : 'shared';
  const interest = account.interest === null
    ? []
    : [...account.interest]
      .filter(([m]) => m <= month)
      .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
      .map(([m, cents]) => ({ month: m, cents, bookings: bookings.counted.filter((b) => b.date.startsWith(m)) }));
  const received = account.interest === null
    ? null
    : [...account.interest].filter(([m]) => m <= month).reduce((sum, [, cents]) => sum + cents, 0);

  return {
    bankAccountId,
    name: account.name,
    kind: bank.kind,
    month,
    rateMilli: account.rateMilli,
    baseRateMilli: bank.rateMilli,
    rateChanges: bank.rateChanges,
    rateSuggestion: rateCheck(db, bank, bookings.counted, month),
    standCents: account.stands.get(month) ?? null,
    receivedCents: received,
    interest,
    excluded: bookings.excluded.filter(inRange),
    interestGap,
  };
}
