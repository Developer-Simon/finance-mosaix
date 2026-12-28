import type { Db } from '../db/database';
import { isInterestBearing, listBankAccounts } from '../balances/bankAccounts';
import type { LedgerHistory } from '../ledger/history';
import type { InterestMark } from '../ledger/types';
import { AmountParseError, parseAmountInput } from '../money';
import { canBeInterest } from './interestMarks';

/** Eine Buchung mit ihrem Anteil, der als Zins zählt oder zählen könnte. */
export interface InterestBooking { transactionId: number; date: string; text: string; cents: number }

export interface InterestChoice {
  /** false = die Buchung kann kein Zins sein. */
  allowed: boolean;
  mark: InterestMark;
  accounts: { id: number; name: string }[];
}

/** Muster für Zinsen im Auszugs- und Buchungstext. */
const INTEREST_TEXT = /zins|\binterest\b/i;
const MAX_CANDIDATES = 50;

export interface InterestBank { id: number; kind: string; accountId: number | null }

interface LineRow {
  line_id: number; transaction_id: number; date: string; text: string; cents: number;
  category_kind: 'income' | 'saving'; linked: number; marked: number; mark_bank: number | null;
}

/** Zeilen des Bankkontos, die Zins sein können: eigenes Buchungskonto, Zeilen seiner Auszüge oder von Hand zugeordnet. */
function linesOf(db: Db, bank: InterestBank, own: boolean): LineRow[] {
  return db.prepare(
    `SELECT l.id AS line_id, t.id AS transaction_id, t.date, t.text, l.amount_cents AS cents, c.kind AS category_kind,
            EXISTS (SELECT 1 FROM deposit_links d WHERE d.transaction_id = t.id) AS linked,
            m.transaction_id IS NOT NULL AS marked, m.bank_account_id AS mark_bank
       FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id
       JOIN categories c ON c.id = l.category_id AND c.kind IN ('income', 'saving')
       LEFT JOIN interest_marks m ON m.transaction_id = t.id
      WHERE t.is_correction = 0
        AND ((? = 1 AND t.account_id = ?)
          OR m.bank_account_id = ?
          OR EXISTS (SELECT 1 FROM statement_sources s
                      WHERE s.transaction_id = t.id AND s.bank_account_id = ? AND (s.line_id IS NULL OR s.line_id = l.id)))
      ORDER BY t.date DESC, t.id DESC, l.id`,
  ).all(own ? 1 : 0, bank.accountId ?? 0, bank.id, bank.id) as LineRow[];
}

/**
 * Zählt die Zeile als Zins? Eine Zuordnung von Hand entscheidet allein. Sonst zählt beim Tagesgeld jede Einnahme.
 * Alles andere braucht „Zins“ oder „interest“ im Auszug (sonst im Buchungstext); unter Sparen/Investment nur als Gutschrift.
 */
function counts(db: Db, bank: InterestBank, line: LineRow): boolean {
  if (line.marked) return line.mark_bank === bank.id && !line.linked;
  if (bank.kind === 'savings' && line.category_kind === 'income') return true;
  if (line.linked || (line.category_kind === 'saving' && line.cents <= 0)) return false;
  const sources = db.prepare(
    `SELECT operation, counterparty, purpose FROM statement_sources
      WHERE bank_account_id = ? AND transaction_id = ? AND (line_id IS NULL OR line_id = ?)`,
  ).all(bank.id, line.transaction_id, line.line_id) as { operation: string; counterparty: string | null; purpose: string }[];
  return sources.length === 0
    ? INTEREST_TEXT.test(line.text)
    : sources.some((s) => [s.operation, s.counterparty ?? '', s.purpose].some((text) => INTEREST_TEXT.test(text)));
}

/** Fasst Zeilen je Buchung zusammen; die Reihenfolge der Zeilen bleibt. */
function toBookings(lines: readonly LineRow[]): InterestBooking[] {
  const result = new Map<number, InterestBooking>();
  for (const line of lines) {
    const booking = result.get(line.transaction_id);
    if (booking) booking.cents += line.cents;
    else result.set(line.transaction_id, { transactionId: line.transaction_id, date: line.date, text: line.text, cents: line.cents });
  }
  return [...result.values()];
}

/** Die als Zins gezählten Buchungen (neueste zuerst) und die von Hand ausgeschlossenen. */
export function interestBookings(db: Db, bank: InterestBank, own: boolean): { counted: InterestBooking[]; excluded: InterestBooking[] } {
  const lines = linesOf(db, bank, own);
  return {
    counted: toBookings(lines.filter((line) => counts(db, bank, line))),
    excluded: toBookings(lines.filter((line) => line.marked && line.mark_bank === null)),
  };
}

/** Gehört das Buchungskonto allein diesem Bankkonto? */
export function ownsAccount(banks: readonly { accountId: number | null }[], bank: { accountId: number | null }): boolean {
  return bank.accountId !== null && banks.filter((b) => b.accountId === bank.accountId).length === 1;
}

/** Buchungen, die sich von Hand als Zins des Kontos zuordnen lassen und noch nicht zählen; Suche nach Text oder Betrag. */
export function interestCandidates(db: Db, bankAccountId: number, q: string): InterestBooking[] {
  const banks = listBankAccounts(db);
  const bank = banks.find((b) => b.id === bankAccountId);
  if (!bank) return [];
  const counted = new Set(interestBookings(db, bank, ownsAccount(banks, bank)).counted.map((b) => b.transactionId));
  const rows = db.prepare(
    `SELECT l.id AS line_id, t.id AS transaction_id, t.date, t.text, l.amount_cents AS cents
       FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id
       JOIN categories c ON c.id = l.category_id AND c.kind IN ('income', 'saving')
      WHERE t.is_correction = 0 AND NOT EXISTS (SELECT 1 FROM deposit_links d WHERE d.transaction_id = t.id)
        AND (? IS NULL OR t.account_id = ?)
      ORDER BY t.date DESC, t.id DESC, l.id`,
  ).all(bank.accountId, bank.accountId) as LineRow[];
  const needle = q.trim().toLowerCase();
  let amount: number | null = null;
  if (needle !== '') {
    try {
      amount = Math.abs(parseAmountInput(q.trim()).cents);
    } catch (err) {
      if (!(err instanceof AmountParseError)) throw err;
    }
  }
  return toBookings(rows)
    .filter((b) => !counted.has(b.transactionId) && b.cents > 0 && (b.text.toLowerCase().includes(needle) || b.cents === amount))
    .slice(0, MAX_CANDIDATES);
}

/** Was sich für eine Buchung wählen lässt. */
export function interestChoice(db: Db, transactionId: number): InterestChoice {
  const row = db.prepare('SELECT bank_account_id FROM interest_marks WHERE transaction_id = ?')
    .get(transactionId) as { bank_account_id: number | null } | undefined;
  return {
    allowed: canBeInterest(db, transactionId),
    mark: row === undefined ? null : row.bank_account_id ?? 'none',
    accounts: listBankAccounts(db).filter((b) => isInterestBearing(b) && !b.archived).map((b) => ({ id: b.id, name: b.name })),
  };
}

/** Ordnet eine Buchung von Hand zu, als ein Undo-Schritt. Geprüft wird in applyInterestMark. */
export function setInterestMark(history: LedgerHistory, transactionId: number, mark: InterestMark): void {
  history.apply([{ type: 'markInterest', id: transactionId, mark }]);
}
