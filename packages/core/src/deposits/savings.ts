import type { Db } from '../db/database';
import { isInterestBearing, listBankAccounts, rateAt } from '../balances/bankAccounts';
import { balanceReport } from '../balances/report';
import { interestBookings, ownsAccount } from './interest';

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
  const monthSet = new Set(months);
  const lastDay = `${[...months].sort().at(-1) ?? ''}-31`;

  const result: SavingsAccount[] = [];
  for (const bank of bankAccounts) {
    if (!isInterestBearing(bank)) continue;
    const checks = db.prepare(
      'SELECT month, amount_cents FROM balance_checks WHERE bank_account_id = ? AND amount_cents IS NOT NULL',
    ).all(bank.id) as { month: string; amount_cents: number }[];
    const recorded = new Map(checks.map((c) => [c.month, c.amount_cents]));
    if (bank.archived && !months.some((month) => recorded.has(month))) continue;

    const own = ownsAccount(bankAccounts, bank);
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

    const assigned = db.prepare(
      'SELECT 1 FROM statement_sources WHERE bank_account_id = ? UNION ALL SELECT 1 FROM interest_marks WHERE bank_account_id = ? LIMIT 1',
    ).get(bank.id, bank.id) !== undefined;
    let interest: Map<string, number> | null = null;
    if (own || assigned) {
      interest = new Map();
      for (const booking of interestBookings(db, bank, own).counted) {
        const month = booking.date.slice(0, 7);
        if (monthSet.has(month)) interest.set(month, (interest.get(month) ?? 0) + booking.cents);
      }
    }

    result.push({ bankAccountId: bank.id, name: bank.name, rateMilli: rateAt(bank, lastDay), stands, interest });
  }
  return result;
}
