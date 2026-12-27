import type { Db } from '../db/database';
import { findBankAccountByExcelName } from '../balances/bankAccounts';
import type { BalanceValue } from '../ledger/types';
import type { BalanceDiffRow, DiffAction, DiffStatus } from './reconcile';
import type { ParsedSheet } from './types';

/** Ziel eines Excel-Kontonamens: vorhandenes Bankkonto, neues Bankkonto oder überspringen. */
export type BankTarget = { bankAccountId: number } | { create: { name: string; account: number | `new:${string}` | null; kind?: 'savings' } } | { skip: true };
export interface BankProposal { name: string; target: BankTarget; source: 'saved' | 'name' | 'new' }

interface BalanceState { amount_cents: number | null; expression: string | null; excel_cents: number | null; excel_expression: string | null }

export const keyOf = (name: string): string => name.trim().toLowerCase();

/** Vergleich nach Cent und Ausdruck. */
export const sameValue = (a: BalanceValue | null, b: BalanceValue | null): boolean => {
  if (a === null || b === null) return a === b;
  return a.cents === b.cents && (a.expression ?? null) === (b.expression ?? null);
};

const valueOf = (cents: number | null, expression: string | null): BalanceValue | null =>
  cents === null ? null : { cents, expression };

/**
 * Schlägt je Excel-Kontonamen (über alle Blätter, ohne Groß/Klein) ein Bankkonto vor:
 * gespeicherter Alias, sonst gleicher Name, sonst ein neues Bankkonto.
 */
export function proposeBankAccounts(db: Db, sheets: ParsedSheet[]): BankProposal[] {
  const proposals: BankProposal[] = [];
  const seen = new Set<string>();
  for (const sheet of sheets) {
    for (const balance of sheet.balances ?? []) {
      const key = keyOf(balance.name);
      if (seen.has(key)) continue;
      seen.add(key);
      const alias = db.prepare(
        'SELECT bank_account_id FROM bank_account_aliases WHERE source_name = ? COLLATE NOCASE',
      ).get(balance.name.trim()) as { bank_account_id: number } | undefined;
      if (alias) {
        proposals.push({ name: balance.name, target: { bankAccountId: alias.bank_account_id }, source: 'saved' });
        continue;
      }
      const match = findBankAccountByExcelName(db, balance.name);
      proposals.push(match
        ? { name: balance.name, target: { bankAccountId: match.id }, source: 'name' }
        : { name: balance.name, target: { create: { name: balance.name.trim(), account: null } }, source: 'new' });
    }
  }
  return proposals;
}

/** Bankkonto-Id zu einem Excel-Namen; fehlt die Zuordnung, gilt der Alias bzw. Name. Neue Konten haben keine Id. */
function bankIdOf(db: Db, name: string, bankAccounts: Record<string, BankTarget>): number | null {
  const target = bankAccounts[name];
  if (target !== undefined) return 'bankAccountId' in target ? target.bankAccountId : null;
  return findBankAccountByExcelName(db, name)?.id ?? null;
}

/**
 * Dreiwege-Abgleich der Kontostände eines Blatts für den Monat.
 * excel = Wert im Blatt, app = Wert in der App (amount_cents), base = zuletzt übernommener Excel-Wert.
 * Ohne Block (balances null) gibt es keine Zeilen.
 */
export function reconcileBalances(
  db: Db, sheet: ParsedSheet, month: string, bankAccounts: Record<string, BankTarget>,
): BalanceDiffRow[] {
  if (sheet.balances === null) return [];
  const rows: BalanceDiffRow[] = [];
  const matched = new Set<number>();
  const stateOf = db.prepare(
    'SELECT amount_cents, expression, excel_cents, excel_expression FROM balance_checks WHERE bank_account_id = ? AND month = ?',
  );

  for (const balance of sheet.balances) {
    const target = bankAccounts[balance.name];
    if (target !== undefined && 'skip' in target) continue;
    const bankAccountId = bankIdOf(db, balance.name, bankAccounts);
    if (bankAccountId !== null) matched.add(bankAccountId);
    const excel: BalanceValue = { cents: balance.cents, expression: balance.expression };
    const common = {
      key: `balance:${month}#${keyOf(balance.name)}`, name: balance.name, bankAccountId, excel,
    };

    const state = bankAccountId === null
      ? undefined
      : stateOf.get(bankAccountId, month) as BalanceState | undefined;
    if (state === undefined) {
      rows.push({
        ...common, status: 'new', app: null, base: null,
        defaultAction: 'add', allowed: ['add', 'skip'],
      });
      continue;
    }

    const app = valueOf(state.amount_cents, state.expression);
    if (state.excel_cents === null) {
      // Handwert ohne Excel-Zustand: gleich ist unverändert, sonst ein Konflikt ohne Vorgabe.
      const same = sameValue(excel, app);
      rows.push({
        ...common, status: same ? 'unchanged' : 'conflict', app, base: null,
        defaultAction: same ? 'take_excel' : null,
        allowed: same ? ['take_excel'] : ['take_excel', 'keep_app'],
      });
      continue;
    }

    const last = valueOf(state.excel_cents, state.excel_expression);
    const E = excel;
    let status: DiffStatus;
    let defaultAction: DiffAction | null;
    let allowed: DiffAction[];
    if (sameValue(E, app)) {
      status = 'unchanged'; defaultAction = 'take_excel'; allowed = ['take_excel'];
    } else if (sameValue(app, last)) {
      status = 'excel_changed'; defaultAction = 'take_excel'; allowed = ['take_excel', 'keep_app'];
    } else if (sameValue(E, last)) {
      // Auch eine in der App geleerte Zeile (app null) landet hier, wenn Excel unverändert ist.
      status = 'app_changed'; defaultAction = 'keep_app'; allowed = ['keep_app', 'take_excel'];
    } else {
      status = 'conflict'; defaultAction = null; allowed = ['take_excel', 'keep_app'];
    }
    rows.push({ ...common, status, app, base: last, defaultAction, allowed });
  }

  // Stände mit Excel-Zustand, zu denen das Blatt keinen Namen mehr hat.
  const orphans = db.prepare(
    `SELECT c.bank_account_id, b.name, c.amount_cents, c.expression, c.excel_cents, c.excel_expression
       FROM balance_checks c JOIN bank_accounts b ON b.id = c.bank_account_id
      WHERE c.month = ? AND c.excel_cents IS NOT NULL ORDER BY b.sort_order, b.id`,
  ).all(month) as ({ bank_account_id: number; name: string } & BalanceState)[];
  for (const orphan of orphans) {
    if (matched.has(orphan.bank_account_id)) continue;
    rows.push({
      key: `balance:${month}#id:${orphan.bank_account_id}`, name: orphan.name, bankAccountId: orphan.bank_account_id,
      status: 'missing_in_excel', excel: null,
      app: valueOf(orphan.amount_cents, orphan.expression),
      base: valueOf(orphan.excel_cents, orphan.excel_expression),
      defaultAction: 'keep', allowed: ['keep', 'delete'],
    });
  }
  return rows;
}
