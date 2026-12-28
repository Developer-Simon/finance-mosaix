import type { Db } from '../db/database';
import { listBankAccounts } from '../balances/bankAccounts';
import type { BankAccount } from '../balances/bankAccounts';
import { balanceMonths, sumOf } from '../balances/chain';
import { bookedPerAccount, relevantAccountIds, splitMonthOf } from '../balances/report';
import { closeDateOf, interestOf, isDue, maturityOf, monthOf, standAt, standBefore } from '../deposits/calc';
import { listDeposits } from '../deposits/store';
import type { DepositData } from '../deposits/types';
import { averageExpense } from './metrics';
import { lastMonths, monthsBetween, previousMonth } from './months';
import { monthlyTotals } from './queries';
import type { MonthRange } from './queries';
import { assertRange } from './reports';

export type WealthLayer = 'cash' | 'savings' | 'deposit';
/** Fortgeschrieben: `booked` = laut Buchungen, sonst der Monat des letzten erfassten Stands. */
export type Carried = 'booked' | string;
export interface WealthItem {
  layer: WealthLayer;
  id: number;
  name: string;
  cents: number;
  carried: Carried | null;
  /** Fälligkeit eines fälligen, nicht zurückgezahlten Festgelds, sonst null. */
  dueSince: string | null;
}
export interface WealthPoint {
  month: string;
  cashCents: number;
  savingsCents: number;
  depositCents: number;
  cashCarried: boolean;
  savingsCarried: boolean;
  /** Änderung zum Vormonat; null, wenn einer der beiden Monate unvollständig ist oder der Vormonat fehlt. */
  deltaCents: number | null;
  /** Mittlere Monatsausgaben der zwölf Monate bis hier. */
  averageExpenseCents: number | null;
  items: WealthItem[];
}
export interface WealthChange {
  from: string;
  to: string;
  savedCents: number;
  interestCents: number;
  investedCents: number;
  transferCents: number;
  newCents: number;
  newNames: string[];
  unexplainedCents: number;
  totalCents: number;
}
/** recorded: Das Buch hat überhaupt Stände, auch wenn keiner im Zeitraum liegt. */
export interface WealthReport { points: WealthPoint[]; change: WealthChange | null; recorded: boolean }

const total = (p: WealthPoint): number => p.cashCents + p.savingsCents + p.depositCents;
const isComplete = (p: WealthPoint): boolean => !p.cashCarried && !p.savingsCarried;
const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), Math.max(max, 0));

/** Erster Monat, in dem ein Festgeld bekannt ist. */
function depositSince({ deposit, stands, links }: DepositData): string | null {
  const months = [
    ...(deposit.terms ? [monthOf(deposit.terms.start)] : []),
    ...stands.filter((s) => s.value !== null).map((s) => s.month),
    ...links.map((l) => monthOf(l.date)),
  ].sort();
  return months[0] ?? null;
}

interface Stand { cents: number; carried: Carried | null }

/** Stand eines Bankkontos je Monat; null vor dem ersten und bei archivierten nach dem letzten erfassten Stand. */
function bankStands(db: Db, banks: BankAccount[], months: string[], recorded: Map<number, Map<string, number>>) {
  const balances = new Map(balanceMonths(db, months[0]!, months[months.length - 1]!).map((b) => [b.month, b]));
  const assigned = new Set(banks.map((b) => b.accountId).filter((id) => id !== null));
  const split = splitMonthOf(db);
  const own = (bank: BankAccount): boolean =>
    bank.accountId !== null && banks.filter((b) => b.accountId === bank.accountId).length === 1;

  return {
    balances,
    standOf(bank: BankAccount, month: string): Stand | null {
      const checks = recorded.get(bank.id);
      if (!checks) return null;
      const cents = checks.get(month);
      if (cents !== undefined) return { cents, carried: null };
      const known = [...checks.keys()].sort();
      if (month < known[0]!) return null;
      if (bank.archived && month > known[known.length - 1]!) return null;
      const balance = balances.get(month)!;
      if (own(bank) && bookedPerAccount(relevantAccountIds(balance, assigned).size, split, month)) {
        return { cents: balance.end.get(bank.accountId!) ?? 0, carried: 'booked' };
      }
      const last = known.filter((m) => m < month).pop()!;
      return { cents: checks.get(last)!, carried: last };
    },
  };
}

/** Vermögen ohne Depot: Stände je Monat und die Zerlegung der Veränderung. Liest nur. `today` kommt vom Aufrufer. */
export function wealthReport(db: Db, range: MonthRange, today: string): WealthReport {
  assertRange(range);
  const banks = listBankAccounts(db);
  const deposits = listDeposits(db);
  const recorded = new Map<number, Map<string, number>>();
  for (const row of db.prepare(
    'SELECT bank_account_id AS id, month, amount_cents AS cents FROM balance_checks WHERE amount_cents IS NOT NULL',
  ).all() as { id: number; month: string; cents: number }[]) {
    recorded.set(row.id, (recorded.get(row.id) ?? new Map<string, number>()).set(row.month, row.cents));
  }

  const bankMonths = [...recorded.values()].flatMap((m) => [...m.keys()]).sort();
  const first = bankMonths[0] ?? deposits.map(depositSince).filter((m) => m !== null).sort()[0];
  const last = range.to < monthOf(today) ? range.to : monthOf(today);
  if (first === undefined || first > last || range.from > last) return { points: [], change: null, recorded: first !== undefined };

  const months = monthsBetween(first, last);
  const { balances, standOf } = bankStands(db, banks, months, recorded);
  const totalsFrom = lastMonths(first, 12)[0]!;
  const totals = monthlyTotals(db, { from: totalsFrom, to: last });
  const offset = totals.length - months.length;

  const all: WealthPoint[] = months.map((month, i) => {
    const items: WealthItem[] = [];
    for (const bank of banks) {
      const stand = standOf(bank, month);
      if (stand) items.push({ layer: bank.kind === 'savings' ? 'savings' : 'cash', id: bank.id, name: bank.name, ...stand, dueSince: null });
    }
    for (const data of deposits) {
      const { cents } = standAt(data, month);
      if (cents === 0) continue;
      const maturity = data.deposit.terms && isDue(data, today) ? maturityOf(data.deposit.terms) : null;
      items.push({
        layer: 'deposit', id: data.deposit.id, name: data.deposit.name, cents, carried: null,
        dueSince: maturity !== null && monthOf(maturity) <= month ? maturity : null,
      });
    }
    const of = (layer: WealthLayer) => items.filter((item) => item.layer === layer);
    const sum = (layer: WealthLayer) => of(layer).reduce((s, item) => s + item.cents, 0);
    return {
      month,
      cashCents: sum('cash'), savingsCents: sum('savings'), depositCents: sum('deposit'),
      cashCarried: of('cash').some((item) => item.carried !== null),
      savingsCarried: of('savings').some((item) => item.carried !== null),
      deltaCents: null,
      averageExpenseCents: averageExpense(totals.slice(offset + i - 11, offset + i + 1)),
      items,
    };
  });
  for (let i = 1; i < all.length; i++) {
    if (isComplete(all[i]!) && isComplete(all[i - 1]!)) all[i]!.deltaCents = total(all[i]!) - total(all[i - 1]!);
  }

  const points = all.filter((p) => p.month >= range.from);
  const end = points.filter(isComplete).pop();
  const start = all.filter((p) => p.month < range.from && isComplete(p)).pop() ?? points.find(isComplete);
  if (!start || !end || start.month >= end.month) return { points, change: null, recorded: true };

  const inside = (month: string): boolean => month > start.month && month <= end.month;
  const flow = totals.filter((t) => inside(t.month))
    .reduce((s, t) => ({ saved: s.saved + t.incomeCents - t.expenseCents, invested: s.invested + t.investedCents }), { saved: 0, invested: 0 });
  const booked = months.filter(inside).reduce((s, m) => s + sumOf(balances.get(m)!.change), 0);

  // Neue Bankkonten: nur, soweit ihr erster Stand den ungeklärten Rest des Monats verkleinert.
  const newNames: string[] = [];
  let newBanks = 0;
  for (let i = 1; i < all.length; i++) {
    const month = all[i]!.month;
    if (!inside(month)) continue;
    const bankCents = (p: WealthPoint) => p.cashCents + p.savingsCents;
    let rest = bankCents(all[i]!) - bankCents(all[i - 1]!) - sumOf(balances.get(month)!.change);
    for (const bank of banks) {
      const checks = recorded.get(bank.id);
      if (!checks || [...checks.keys()].sort()[0] !== month) continue;
      const cents = checks.get(month)!;
      if (Math.abs(rest - cents) >= Math.abs(rest)) continue;
      rest -= cents;
      newBanks += cents;
      newNames.push(bank.name);
    }
  }

  const linesOf = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN c.kind IN ('income', 'expense') OR c.id IS NULL THEN l.amount_cents END), 0) AS result,
           COALESCE(SUM(CASE WHEN c.kind = 'transfer' THEN l.amount_cents END), 0) AS transfer
      FROM transaction_lines l LEFT JOIN categories c ON c.id = l.category_id
     WHERE l.transaction_id = ?`);
  const matching = db.prepare(`
    SELECT 1 FROM transaction_lines l
      JOIN transactions t ON t.id = l.transaction_id
      JOIN categories c ON c.id = l.category_id AND c.kind IN ('saving', 'transfer')
     WHERE l.amount_cents = ? AND substr(t.date, 1, 7) IN (?, ?) LIMIT 1`);

  // Je Buchung nur einmal zählen, auch wenn sie zu mehreren Festgeldern gehört.
  const linked = new Map<number, { result: number; transfer: number; month: string }>();
  for (const link of deposits.flatMap((data) => data.links)) {
    if (linked.has(link.transactionId)) continue;
    linked.set(link.transactionId, { ...(linesOf.get(link.transactionId) as { result: number; transfer: number }), month: monthOf(link.date) });
  }
  const linkedTransfer = [...linked.values()].filter((l) => inside(l.month)).reduce((s, l) => s + l.transfer, 0);
  /** Schon unter „Gespart“ gezählter Teil einer Buchung, höchstens `max`; jeder Cent wird nur einmal vergeben. */
  const take = (transactionId: number, max: number): number => {
    const lines = linked.get(transactionId)!;
    const cents = clamp(lines.result, max);
    lines.result -= cents;
    return cents;
  };

  let interest = 0;
  let newDeposits = 0;
  for (const data of deposits) {
    // Zinsen: erhaltene und solche, die der berechnete Stand schon enthält.
    for (const entry of interestOf(data, today)) {
      const inStand = data.deposit.terms?.mode !== 'payout' && standAt(data, entry.month).kind === 'computed';
      if (inside(entry.month) && (entry.received || inStand)) interest += entry.cents;
    }
    const close = closeDateOf(data);
    for (const link of data.links) {
      if (link.role === 'interest' && inside(monthOf(link.date))) interest -= take(link.transactionId, link.cents);
    }
    const repayments = data.links.filter((link) => link.role === 'repayment');
    if (repayments.length > 0 && close !== null && inside(monthOf(close))) {
      let open = repayments.reduce((s, link) => s + link.cents, 0) - standBefore(data, close);
      for (const link of repayments) {
        const cents = take(link.transactionId, open);
        interest -= cents;
        open -= cents;
      }
    }

    const since = all.find((p) => p.items.some((item) => item.layer === 'deposit' && item.id === data.deposit.id));
    if (!since || !inside(since.month)) continue;
    const { cents } = standAt(data, since.month);
    const funded = data.links.some((l) => l.role === 'open')
      || matching.get(-cents, since.month, previousMonth(since.month)) !== undefined;
    if (funded) continue;
    newDeposits += cents;
    newNames.push(data.deposit.name);
  }

  const transfers = booked - flow.saved + flow.invested;
  const depositDelta = end.depositCents - start.depositCents;
  const totalCents = total(end) - total(start);
  return {
    recorded: true,
    points,
    change: {
      from: start.month,
      to: end.month,
      savedCents: flow.saved,
      interestCents: interest,
      investedCents: -flow.invested + linkedTransfer + depositDelta - interest - newDeposits,
      transferCents: transfers - linkedTransfer,
      newCents: newBanks + newDeposits,
      newNames,
      unexplainedCents: totalCents - depositDelta - booked - newBanks,
      totalCents,
    },
  };
}
