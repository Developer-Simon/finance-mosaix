import type { Db } from '../db/database';
import { balanceMonths, pendingCorrections, sumOf } from './chain';
import type { MonthBalance, PendingCorrection } from './chain';
import { listBankAccounts } from './bankAccounts';
import type { BankAccount, BankAccountKind } from './bankAccounts';
import type { BalanceSource } from '../ledger/types';

export interface BankRow {
  bankAccountId: number;
  name: string;
  kind: BankAccountKind;
  cents: number | null;
  expression: string | null;
  source: BalanceSource | null;
  /** Auszugswert, nur bei offener Abweichung zum Stand. */
  statementCents: number | null;
}

export interface Completeness { recorded: number; expected: number }

export interface BalanceGroup extends Completeness {
  accountId: number;
  name: string;
  rows: BankRow[];
  bankCents: number;
  /** null vor der Aufteilung. */
  bookedCents: number | null;
  /** null, wenn unvollständig oder vor der Aufteilung. */
  diffCents: number | null;
  correction: { transactionId: number; cents: number; text: string; categoryId: number | null } | null;
}

export interface BalanceReport {
  month: string;
  groups: BalanceGroup[];
  unassigned: BankRow[];
  total: Completeness & { bankCents: number; bookedCents: number; diffCents: number | null };
  splitMonth: string | null;
  perAccount: boolean;
  canSplit: boolean;
  /** null auch bei baseline. */
  jump: { cents: number; accountName: string } | null;
  /** Datum bis Monatsende; leer ohne Excel-Import im Buch. */
  pending: PendingCorrection[];
  correctionCategoryId: number | null;
  /** Ein Buchungskonto mit Bankkonto hat eine Differenz und fehlt in der Aufteilung. */
  needsSplit: boolean;
}

export interface SplitProposal {
  month: string;
  amounts: { accountId: number; name: string; cents: number }[];
  remainderAccountId: number | null;
}

interface CheckRow {
  bank_account_id: number;
  amount_cents: number | null;
  expression: string | null;
  source: BalanceSource;
  statement_cents: number | null;
  statement_decided_cents: number | null;
}

/** Bankkonten, die im Monat erwartet werden: mit Stand, aktive ohne Stand oder mit erstem Stand bis Monat, archivierte innerhalb ihrer Stände. */
export function expectedBankAccounts(db: Db, month: string): BankAccount[] {
  const withStand = new Set((db.prepare(
    'SELECT bank_account_id FROM balance_checks WHERE month = ? AND amount_cents IS NOT NULL',
  ).all(month) as { bank_account_id: number }[]).map((r) => r.bank_account_id));
  return listBankAccounts(db).filter((account) => {
    if (withStand.has(account.id)) return true;
    const range = db.prepare(
      'SELECT MIN(month) AS first, MAX(month) AS last FROM balance_checks WHERE bank_account_id = ? AND amount_cents IS NOT NULL',
    ).get(account.id) as { first: string | null; last: string | null };
    if (range.first === null) return !account.archived;
    if (!account.archived) return range.first <= month;
    return range.first <= month && range.last !== null && month <= range.last;
  });
}

/** Offene Korrekturen bis Monatsende. Ohne Excel-Import im Buch gibt es keine. */
function pendingUntil(db: Db, month: string): PendingCorrection[] {
  if (!db.prepare('SELECT 1 FROM import_sources LIMIT 1').get()) return [];
  const end = `${month}-31`;
  return pendingCorrections(db).filter((p) => p.date <= end);
}

/** Buchungskonten, die in einem Monat zählen: mit Bankkonto oder mit einem Betrag. */
export function relevantAccountIds(balance: MonthBalance, assigned: ReadonlySet<number | null>): Set<number> {
  return new Set([...balance.end.keys()].filter((id) => assigned.has(id)
    || (balance.start.get(id) ?? 0) !== 0
    || (balance.change.get(id) ?? 0) !== 0
    || (balance.end.get(id) ?? 0) !== 0));
}

export function splitMonthOf(db: Db): string | null {
  const row = db.prepare('SELECT month FROM opening_split LIMIT 1').get() as { month: string } | undefined;
  return row?.month ?? null;
}

/** Gelten die Buchungsstände im Monat je Konto? Vor der Aufteilung nur bei höchstens einem Konto. */
export const bookedPerAccount = (accounts: number, splitMonth: string | null, month: string): boolean =>
  accounts <= 1 || (splitMonth !== null && month >= splitMonth);

export function balanceReport(db: Db, month: string): BalanceReport {
  const checks = new Map((db.prepare(
    'SELECT bank_account_id, amount_cents, expression, source, statement_cents, statement_decided_cents FROM balance_checks WHERE month = ?',
  ).all(month) as CheckRow[]).map((r) => [r.bank_account_id, r]));
  const bankAccounts = listBankAccounts(db);
  const accountOf = new Map(bankAccounts.map((b) => [b.id, b.accountId]));

  const rows: BankRow[] = expectedBankAccounts(db, month).map((bank) => {
    const check = checks.get(bank.id);
    const cents = check?.amount_cents ?? null;
    const open = check !== undefined && cents !== null && check.statement_cents !== null
      && check.statement_cents !== cents && check.statement_cents !== check.statement_decided_cents;
    return {
      bankAccountId: bank.id,
      name: bank.name,
      kind: bank.kind,
      cents,
      expression: cents === null ? null : check!.expression,
      source: cents === null ? null : check!.source,
      statementCents: open ? check!.statement_cents : null,
    };
  });

  const balance = balanceMonths(db, month, month).find((m) => m.month === month)!;
  // Konten ohne Bankkonto kommen nach Name (NOCASE); die Gruppen mit Bankkonto ordnet unten ihre Reihenfolge.
  const accounts = db.prepare('SELECT id, name FROM accounts ORDER BY name COLLATE NOCASE').all() as { id: number; name: string }[];
  const assigned = new Set(bankAccounts.filter((b) => b.accountId !== null).map((b) => b.accountId));
  const relevantIds = relevantAccountIds(balance, assigned);
  const relevant = accounts.filter((a) => relevantIds.has(a.id));

  const splitMonth = splitMonthOf(db);
  // Gruppen nach dem kleinsten sort_order ihrer Bankkonten (auch archivierte). Konten ohne Bankkonto stehen hinten.
  const rank = new Map<number, number>();
  for (const bank of bankAccounts) {
    if (bank.accountId === null) continue;
    rank.set(bank.accountId, Math.min(rank.get(bank.accountId) ?? Infinity, bank.sortOrder));
  }
  const rankOf = (accountId: number) => rank.get(accountId) ?? Infinity;
  relevant.sort((a, b) => (rankOf(a.id) === rankOf(b.id) ? 0 : rankOf(a.id) < rankOf(b.id) ? -1 : 1));
  const perAccount = bookedPerAccount(relevantIds.size, splitMonth, month);

  const pending = pendingUntil(db, month);
  // Gruppen zeigen die offene Korrektur des Monats auch ohne Excel-Import; `pending` bleibt import-gated.
  const openNow = pendingCorrections(db).filter((p) => p.date.startsWith(`${month}-`));

  const groups: BalanceGroup[] = relevant.map((account) => {
    const groupRows = rows.filter((r) => accountOf.get(r.bankAccountId) === account.id);
    const recorded = groupRows.filter((r) => r.cents !== null).length;
    const expected = groupRows.length;
    const bankCents = groupRows.reduce((sum, r) => sum + (r.cents ?? 0), 0);
    const bookedCents = perAccount ? (balance.end.get(account.id) ?? 0) : null;
    const complete = expected > 0 && recorded === expected;
    const open = openNow.filter((p) => p.accountId === account.id);
    const correction = open.length > 0 ? openCorrection(db, open) : null;
    return {
      accountId: account.id,
      name: account.name,
      rows: groupRows,
      recorded,
      expected,
      bankCents,
      bookedCents,
      diffCents: complete && bookedCents !== null ? bankCents - bookedCents : null,
      correction,
    };
  });

  const recordedAll = rows.filter((r) => r.cents !== null).length;
  const bankAll = rows.reduce((sum, r) => sum + (r.cents ?? 0), 0);
  const bookedAll = sumOf(balance.end);
  const totalComplete = rows.length > 0 && recordedAll === rows.length;
  const unassigned = rows.filter((r) => accountOf.get(r.bankAccountId) == null);
  const canSplit = totalComplete && unassigned.length === 0 && relevant.length > 1;

  const jump = !balance.baseline && balance.jumpCents !== 0 && balance.jumpAccountId !== null
    ? { cents: balance.jumpCents, accountName: accounts.find((a) => a.id === balance.jumpAccountId)?.name ?? '' }
    : null;

  const meta = db.prepare("SELECT value FROM meta WHERE key = 'correction_category_id'").get() as { value: string } | undefined;
  const categoryId = meta ? Number(meta.value) : null;
  const correctionCategoryId = categoryId !== null && db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)
    ? categoryId
    : null;

  // Ein neues Konto mit Bankkonto nach einer Aufteilung: es steht noch in keiner Zeile der Aufteilung.
  const splitAccounts = new Set((db.prepare('SELECT account_id FROM opening_split').all() as { account_id: number }[])
    .map((r) => r.account_id));
  const needsSplit = canSplit && splitMonth !== null
    && groups.some((g) => g.expected > 0 && !splitAccounts.has(g.accountId) && g.diffCents !== null && g.diffCents !== 0);

  return {
    month,
    groups,
    unassigned,
    total: {
      recorded: recordedAll,
      expected: rows.length,
      bankCents: bankAll,
      bookedCents: bookedAll,
      diffCents: totalComplete ? bankAll - bookedAll : null,
    },
    splitMonth,
    perAccount,
    canSplit,
    jump,
    pending,
    correctionCategoryId,
    needsSplit,
  };
}

/** Die offene Korrektur eines Kontos im Monat: Summe ihrer Teilzeilen, Text und Kategorie der ersten Zeile. */
function openCorrection(db: Db, open: PendingCorrection[]): BalanceGroup['correction'] {
  const first = open[0]!;
  const detail = db.prepare(
    `SELECT t.text AS text, l.category_id AS category_id
       FROM transactions t JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.id = ? ORDER BY l.position LIMIT 1`,
  ).get(first.transactionId) as { text: string; category_id: number | null };
  return {
    transactionId: first.transactionId,
    cents: first.cents,
    text: detail.text,
    categoryId: detail.category_id,
  };
}

/** Kurzfassung für die Übersicht. null ohne Stand im Monat. */
export function balanceSummary(db: Db, month: string): (Completeness & { diffCents: number | null }) | null {
  const hasStand = db.prepare(
    'SELECT 1 FROM balance_checks WHERE month = ? AND amount_cents IS NOT NULL LIMIT 1',
  ).get(month);
  if (!hasStand) return null;
  const { total } = balanceReport(db, month);
  return { recorded: total.recorded, expected: total.expected, diffCents: total.diffCents };
}
