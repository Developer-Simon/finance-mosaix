import type { Db } from '../db/database';
import { isInterestBearing, listBankAccounts } from '../balances/bankAccounts';
import { balanceReport } from '../balances/report';

export interface SavingsAccount {
  bankAccountId: number;
  name: string;
  rateMilli: number | null;
  /** Je Monat; null = nicht ermittelbar. */
  stands: Map<string, number | null>;
  /** Je Monat mit Zinsen; null = nicht zuzuordnen. */
  interest: Map<string, number> | null;
}

/**
 * Verzinste Bankkonten (siehe isInterestBearing) mit Stand und Zinsen in den gefragten Monaten.
 * Archivierte nur, wenn sie in den Monaten einen Stand haben.
 */
export function savingsAccounts(db: Db, months: readonly string[]): SavingsAccount[] {
  const bankAccounts = listBankAccounts(db);
  const reports = new Map(months.map((month) => [month, balanceReport(db, month)]));
  // Wie viele Bankkonten hängen an einem Buchungskonto: nur bei genau einem gilt es als eigenes Konto.
  const banksPerAccount = new Map<number, number>();
  for (const bank of bankAccounts) {
    if (bank.accountId === null) continue;
    banksPerAccount.set(bank.accountId, (banksPerAccount.get(bank.accountId) ?? 0) + 1);
  }
  const monthSet = new Set(months);

  const result: SavingsAccount[] = [];
  for (const bank of bankAccounts) {
    if (!isInterestBearing(bank)) continue;
    const checks = db.prepare(
      'SELECT month, amount_cents FROM balance_checks WHERE bank_account_id = ? AND amount_cents IS NOT NULL',
    ).all(bank.id) as { month: string; amount_cents: number }[];
    const recorded = new Map(checks.map((c) => [c.month, c.amount_cents]));
    if (bank.archived && !months.some((month) => recorded.has(month))) continue;

    const own = bank.accountId !== null && banksPerAccount.get(bank.accountId) === 1;
    const stands = new Map<string, number | null>();
    for (const month of months) {
      const cents = recorded.get(month);
      if (cents !== undefined) {
        stands.set(month, cents);
      } else if (own) {
        const group = reports.get(month)!.groups.find((g) => g.accountId === bank.accountId);
        stands.set(month, group?.bookedCents ?? null);
      } else {
        stands.set(month, null);
      }
    }

    const hasSources = db.prepare('SELECT 1 FROM statement_sources WHERE bank_account_id = ? LIMIT 1').get(bank.id) !== undefined;
    let interest: Map<string, number> | null = null;
    if (bank.kind === 'savings') {
      interest = own || hasSources ? interestOf(db, bank, own, monthSet) : null;
    } else if (own || hasSources) {
      interest = recognizedInterestOf(db, bank, own, monthSet);
    }
    const rate = db.prepare('SELECT rate_milli FROM bank_accounts WHERE id = ?').get(bank.id) as { rate_milli: number | null };

    result.push({ bankAccountId: bank.id, name: bank.name, rateMilli: rate.rate_milli, stands, interest });
  }
  return result;
}

/** Zinsen je Monat aus Einnahmezeilen: eigenes Konto über alle Buchungen, sonst nur über die Zeilen des Auszugs. */
function interestOf(db: Db, bank: { id: number; accountId: number | null }, own: boolean, months: Set<string>): Map<string, number> {
  const rows = db.prepare(
    `SELECT substr(t.date, 1, 7) AS month, SUM(l.amount_cents) AS cents
       FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id
       JOIN categories c ON c.id = l.category_id AND c.kind = 'income'
      WHERE t.is_correction = 0
        AND ((? = 1 AND t.account_id = ?)
          OR EXISTS (SELECT 1 FROM statement_sources s
                      WHERE s.transaction_id = t.id AND s.bank_account_id = ? AND (s.line_id IS NULL OR s.line_id = l.id)))
      GROUP BY month`,
  ).all(own ? 1 : 0, bank.accountId ?? 0, bank.id) as { month: string; cents: number }[];
  return new Map(rows.filter((r) => months.has(r.month)).map((r) => [r.month, r.cents]));
}

/** Muster für Zinsen im Auszugs- und Buchungstext. */
const INTEREST_TEXT = /zins|\binterest\b/i;

/**
 * Zinsen je Monat für verzinste Konten, die kein Tagesgeld sind (etwa ein Verrechnungskonto).
 * Nicht jede Einnahme ist Zins: Gehalt oder Erstattung zählen nur, wenn Text oder Auszug auf Zinsen weisen.
 * Gehört die Zeile zu einem Auszug dieses Bankkontos, entscheidet dessen Text; sonst der Buchungstext.
 * Festgeld-Auszahlungen (deposit_links) zählen nicht, weil das Festgeld sie schon ausweist.
 */
function recognizedInterestOf(db: Db, bank: { id: number; accountId: number | null }, own: boolean, months: Set<string>): Map<string, number> {
  const lines = db.prepare(
    `SELECT l.id AS line_id, t.id AS transaction_id, t.text, substr(t.date, 1, 7) AS month, l.amount_cents AS cents
       FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id
       JOIN categories c ON c.id = l.category_id AND c.kind = 'income'
      WHERE t.is_correction = 0
        AND NOT EXISTS (SELECT 1 FROM deposit_links d WHERE d.transaction_id = t.id)
        AND ((? = 1 AND t.account_id = ?)
          OR EXISTS (SELECT 1 FROM statement_sources s
                      WHERE s.transaction_id = t.id AND s.bank_account_id = ? AND (s.line_id IS NULL OR s.line_id = l.id)))`,
  ).all(own ? 1 : 0, bank.accountId ?? 0, bank.id) as {
    line_id: number; transaction_id: number; text: string; month: string; cents: number;
  }[];
  const sourcesOf = db.prepare(
    `SELECT operation, counterparty, purpose FROM statement_sources
      WHERE bank_account_id = ? AND transaction_id = ? AND (line_id IS NULL OR line_id = ?)`,
  );

  const result = new Map<string, number>();
  for (const line of lines) {
    if (!months.has(line.month)) continue;
    const sources = sourcesOf.all(bank.id, line.transaction_id, line.line_id) as
      { operation: string; counterparty: string | null; purpose: string }[];
    const isInterest = sources.length === 0
      ? INTEREST_TEXT.test(line.text)
      : sources.some((s) => [s.operation, s.counterparty ?? '', s.purpose].some((t) => INTEREST_TEXT.test(t)));
    if (isInterest) result.set(line.month, (result.get(line.month) ?? 0) + line.cents);
  }
  return result;
}
