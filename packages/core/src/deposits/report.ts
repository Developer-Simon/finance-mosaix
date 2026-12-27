import type { Db } from '../db/database';
import { expectedBankAccounts } from '../balances/report';
import { closeDateOf, interestOf, isDue, maturityOf, standAt } from './calc';
import { savingsAccounts } from './savings';
import type { SavingsAccount } from './savings';
import { listDeposits } from './store';
import { suggestLinks } from './suggest';
import type { Deposit, DepositData, StandAt } from './types';

export interface DepositReport {
  month: string;
  /** Der Stichtag, unverändert vom Aufrufer. */
  today: string;
  availableCents: number;
  /** false: ein Tagesgeldstand fehlt. */
  availableComplete: boolean;
  boundCents: number;
  /** Teil von boundCents. */
  dueCents: number;
  /** Januar bis Monat, Tagesgeld und Festgeld. */
  receivedCents: number;
  /** Festgeld, offen bis Ende des Folgejahres. */
  expectedCents: number;
  savings: { bankAccountId: number; name: string; rateMilli: number | null; standCents: number | null; receivedCents: number | null }[];
  /** Namen aller Festgelder des Buchs, auch der beendeten ohne Stand in diesem Jahr; für „Name 2“ beim Neuanlegen. */
  names: string[];
  deposits: { deposit: Deposit; maturity: string | null; closeDate: string | null; due: boolean; stand: StandAt; /** Betrag der ersten vorgeschlagenen Rückzahlung, nur bei due, sonst null. */ suggestedCents: number | null; /** Erster Tag des ersten bekannten Monats. */ since: string | null }[];
  /** 12 Monate des Jahres. */
  stands: { month: string; savingsCents: number; depositCents: number }[];
  /** 24 Monate ab Januar. */
  interest: { month: string; savingsCents: number; depositCents: number; expectedCents: number }[];
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Sortiert nach Fälligkeit (ohne Vertragsdaten zuletzt), dann nach sortOrder. */
function byMaturity(a: { maturity: string | null; deposit: Deposit }, b: { maturity: string | null; deposit: Deposit }): number {
  if (a.maturity === b.maturity) return a.deposit.sortOrder - b.deposit.sortOrder;
  if (a.maturity === null) return 1;
  if (b.maturity === null) return -1;
  return a.maturity < b.maturity ? -1 : 1;
}

/** Erster Monat, aus dem ein Stand oder eine Buchung bekannt ist; für den Zeitstrahl ohne Vertragsdaten. */
function sinceOf(data: DepositData): string | null {
  const months = [
    ...data.stands.filter((s) => s.value !== null).map((s) => s.month),
    ...data.links.map((l) => l.date.slice(0, 7)),
  ].sort();
  return months.length > 0 ? `${months[0]}-01` : null;
}

/** Betrag der ersten vorgeschlagenen Rückzahlung eines Festgelds: sein Anteil bei einem Summenvorschlag. */
function suggestedRepayment(db: Db, depositId: number): number | null {
  const repayment = suggestLinks(db, depositId).find((s) => s.role === 'repayment');
  if (!repayment) return null;
  if (repayment.shares) return repayment.shares.find((s) => s.depositId === depositId)?.cents ?? null;
  return repayment.candidates[0]?.openCents ?? null;
}

/** Auswertung eines Monats: Tagesgeld und Festgeld, dazu Stände und Zinsen des Jahres. `today` kommt vom Aufrufer. */
export function depositReport(db: Db, month: string, today: string): DepositReport {
  const year = Number(month.slice(0, 4));
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);
  const interestMonths = [...yearMonths, ...Array.from({ length: 12 }, (_, i) => `${year + 1}-${pad(i + 1)}`)];
  const lastMonth = `${year + 1}-12`;
  const firstMonth = `${year}-01`;

  const savings: SavingsAccount[] = savingsAccounts(db, interestMonths);
  const deposits: DepositData[] = listDeposits(db);

  // Archivierte Konten ohne Stand in diesem Monat zählen nicht mehr mit.
  const expected = new Set(expectedBankAccounts(db, month).map((b) => b.id));
  const savingsRows = savings
    .filter((account) => expected.has(account.bankAccountId) || account.stands.get(month) != null)
    .map((account) => ({
      bankAccountId: account.bankAccountId,
      name: account.name,
      rateMilli: account.rateMilli,
      standCents: account.stands.get(month) ?? null,
      receivedCents: account.interest === null
        ? null
        : [...account.interest]
          .filter(([m]) => m >= firstMonth && m <= month)
          .reduce((sum, [, cents]) => sum + cents, 0),
    }));
  const availableCents = savingsRows.reduce((sum, row) => sum + (row.standCents ?? 0), 0);
  const availableComplete = savingsRows.every((row) => row.standCents !== null);

  const depositRows = deposits
    .map((data) => ({
      deposit: data.deposit,
      maturity: data.deposit.terms ? maturityOf(data.deposit.terms) : null,
      closeDate: closeDateOf(data),
      due: isDue(data, today),
      stand: standAt(data, month),
      data,
    }));
  const boundCents = depositRows.reduce((sum, row) => sum + row.stand.cents, 0);
  const dueCents = depositRows.filter((row) => row.due).reduce((sum, row) => sum + row.stand.cents, 0);

  // Festgelder ohne Rückzahlung, im Jahr beendete und solche mit Stand im Jahr.
  const shownDeposits = depositRows
    .filter((row) => row.closeDate === null || row.closeDate.startsWith(`${year}-`)
      || yearMonths.some((m) => standAt(row.data, m).cents !== 0))
    .sort(byMaturity)
    .map(({ deposit, maturity, closeDate, due, stand, data }) => ({
      deposit, maturity, closeDate, due, stand, since: sinceOf(data),
      suggestedCents: due ? suggestedRepayment(db, deposit.id) : null,
    }));

  const entries = deposits.flatMap((data) => interestOf(data, today));
  const receivedDeposit = (m: string): number => entries
    .filter((e) => e.received && e.month === m).reduce((sum, e) => sum + e.cents, 0);
  const expectedDeposit = (m: string): number => entries
    .filter((e) => !e.received && e.month === m).reduce((sum, e) => sum + e.cents, 0);
  const savingsInterest = (m: string): number => savings
    .reduce((sum, account) => sum + (account.interest?.get(m) ?? 0), 0);

  const receivedCents = interestMonths
    .filter((m) => m >= firstMonth && m <= month)
    .reduce((sum, m) => sum + savingsInterest(m) + receivedDeposit(m), 0);
  const expectedCents = entries
    .filter((e) => !e.received && e.month <= lastMonth)
    .reduce((sum, e) => sum + e.cents, 0);

  const stands = yearMonths.map((m) => ({
    month: m,
    savingsCents: savings.reduce((sum, account) => sum + (account.stands.get(m) ?? 0), 0),
    depositCents: depositRows.reduce((sum, row) => sum + standAt(row.data, m).cents, 0),
  }));

  const interest = interestMonths.map((m) => ({
    month: m,
    savingsCents: savingsInterest(m),
    depositCents: receivedDeposit(m),
    expectedCents: expectedDeposit(m),
  }));

  return {
    month,
    today,
    availableCents,
    availableComplete,
    boundCents,
    dueCents,
    receivedCents,
    expectedCents,
    savings: savingsRows,
    names: deposits.map((data) => data.deposit.name),
    deposits: shownDeposits,
    stands,
    interest,
  };
}
