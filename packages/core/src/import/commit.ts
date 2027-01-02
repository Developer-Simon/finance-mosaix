import type { Db } from '../db/database';
import { createBankAccount, findBankAccountByExcelName, getBankAccount, isInterestBearing, saveBankAlias } from '../balances/bankAccounts';
import { DuplicateNameError, InvalidDepositError, NotFoundError, UnresolvedConflictsError } from '../errors';
import { createAccount, normalizeName } from '../ledger/accounts';
import { MAX_ABS_CENTS } from '../money';
import { createCategory, listCategories } from '../ledger/categories';
import { closeDateOf, monthOf } from '../deposits/calc';
import { assertTerms, findDepositByExcelName, listDeposits, nextDepositId } from '../deposits/store';
import type { StandKind } from '../deposits/types';
import type { DepositData, DepositOp } from '../deposits/types';
import type { LedgerHistory } from '../ledger/history';
import { getTransaction } from '../ledger/transactions';
import type { BalanceSource, Transaction, LedgerOp, LineInput, TransactionInput, StateOp } from '../ledger/types';
import { canonFromSheetRow, canonKey } from './canon';
import type { CanonLine, CanonRow, CategoryKey, MappingContext } from './canon';
import { proposeAccounts, proposeColumns, saveColumnMappings } from './mapping';
import type { AccountTarget, CategoryTarget } from './mapping';
import { reconcileSheet } from './reconcile';
import { proposeBankAccounts } from './balanceReconcile';
import type { BankTarget } from './balanceReconcile';
import { reconcileDeposits, resolveDepositTargets } from './depositReconcile';
import { carriedOf, sumChoiceOf, sumOpsOf } from './depositSums';
import type { DepositDiffRow, DepositTarget } from './depositReconcile';
import type { DiffAction, DiffRow, LinkAction, RowAction, SheetDiff } from './reconcile';
import type { ParsedSheet, ParsedWorkbook } from './types';
import { assertPortfolioReady, planPortfolio, portfolioOpsOf } from './portfolioImport';
import type { PositionTarget } from './portfolioImport';
import type { PortfolioAction } from './portfolioReconcile';

export interface SheetSelection { name: string; month: string }          // month überschreibt/ersetzt die Erkennung
/** Ein Teil einer geteilten Excel-Zeile; ohne categoryId gilt die Kategorie der Zeile. */
export interface SplitPart { cents: number; text: string; categoryId?: number | null }
export interface CommitRequest {
  fileName: string; data: Uint8Array; workbook: ParsedWorkbook;
  sheets: SheetSelection[];
  columns: Record<string, CategoryTarget>;    // label → Ziel; fehlende Labels → Vorschlag aus proposeColumns
  accounts: Record<string, AccountTarget>;    // Kontoname bzw. '' für „ohne Konto“
  bankAccounts?: Record<string, BankTarget>;  // Excel-Kontoname → Bankkonto; fehlt er, gilt Alias bzw. Name
  deposits?: Record<string, DepositTarget>;   // Excel-Festgeldname → Festgeld; fehlt er, gilt Vorschlag
  decisions: Record<string, RowAction>;       // DiffRow.key → Aktion; fehlende → defaultAction
  depositKinds?: Record<string, StandKind>;    // DepositDiffRow.key → Einordnung; fehlende → Vorschlag
  depositAssignments?: Record<string, number>; // DepositDiffRow.key (Summenzeile) → Festgeld, dem die Differenz gehört
  positions?: Record<string, PositionTarget>;  // PositionProposal.key → Ziel; fehlende → Vorschlag
  portfolioDecisions?: Record<string, PortfolioAction>; // Schlüssel des Depot-Abgleichs → Entscheidung; fehlende → Vorgabe
  splits?: Record<string, SplitPart[]>;       // DiffRow.key → Teile; eine neue Zeile wird zu mehreren Buchungen
}
export interface CommitResult { created: number; updated: number; deleted: number; ignored: number; skipped: number; balances: number; deposits: number; trades: number; prices: number; backupFile: string; canUndo: boolean; canRedo: boolean }

const selectSheets = (workbook: ParsedWorkbook, selections: SheetSelection[]): ParsedSheet[] =>
  selections.map((selection) => {
    const sheet = workbook.sheets.find((s) => s.name === selection.name);
    if (!sheet) throw new NotFoundError('Das Blatt wurde nicht gefunden.');
    return { ...sheet, month: selection.month };
  });

export function buildMappingContext(
  db: Db,
  workbook: ParsedWorkbook,
  req: Pick<CommitRequest, 'sheets' | 'columns' | 'accounts'>,
): MappingContext {
  const sheets = selectSheets(workbook, req.sheets);
  const columns = new Map<string, CategoryTarget>();
  for (const proposal of proposeColumns(db, sheets)) {
    columns.set(proposal.label, req.columns[proposal.label] ?? proposal.target);
  }
  const accounts = new Map<string | null, AccountTarget>();
  for (const proposal of proposeAccounts(db, sheets)) {
    const key = proposal.name ?? '';
    accounts.set(proposal.name, req.accounts[key] ?? proposal.target);
  }
  // There is one proposal per name regardless of case; the other spellings in the sheets share its target.
  const byLowerName = new Map([...accounts].map(([name, target]) => [name?.toLowerCase(), target]));
  for (const sheet of sheets) {
    for (const name of [sheet.opening?.account, ...sheet.rows.map((row) => row.account)]) {
      if (name && !accounts.has(name)) accounts.set(name, byLowerName.get(name.toLowerCase())!);
    }
  }
  return { columns, accounts };
}

export interface Plan { ctx: MappingContext; diffs: SheetDiff[]; sheets: ParsedSheet[]; banks: Record<string, BankTarget>; deposits: Record<string, DepositTarget> }

const keyOf = (name: string): string => name.trim().toLowerCase();

/** Je Kontostand-Name im Blatt ein Ziel: Wunsch, sonst Vorschlag (Alias, Name oder neues Konto). Schlüssel ohne Groß/Klein. */
function resolveBankTargets(db: Db, sheets: ParsedSheet[], requested: Record<string, BankTarget> = {}): Record<string, BankTarget> {
  const wanted = new Map(Object.entries(requested).map(([name, target]) => [keyOf(name), target]));
  const proposals = proposeBankAccounts(db, sheets);
  const banks: Record<string, BankTarget> = {};
  for (const sheet of sheets) {
    for (const balance of sheet.balances ?? []) {
      if (banks[balance.name] !== undefined) continue;
      const key = keyOf(balance.name);
      banks[balance.name] = wanted.get(key) ?? proposals.find((p) => keyOf(p.name) === key)!.target;
    }
  }
  return banks;
}

/** Zwei verschiedene Excel-Namen auf demselben Bankkonto sind ein Fehler. */
function assertDistinctBanks(banks: Record<string, BankTarget>): void {
  const owners = new Map<string, string>();
  for (const [name, target] of Object.entries(banks)) {
    if ('skip' in target) continue;
    const id = 'bankAccountId' in target ? `id:${target.bankAccountId}` : `new:${keyOf(target.create.name)}`;
    const first = owners.get(id);
    if (first !== undefined && keyOf(first) !== keyOf(name)) {
      throw new DuplicateNameError('Zwei Kontostand-Namen zeigen auf dasselbe Bankkonto.', 'bank_account');
    }
    owners.set(id, name);
  }
}

/** Ziele der Festgelder: Wunsch, sonst Vorschlag. Doppelte Ziele, doppelte neue Namen und unbekannte Ids sind Fehler. */
function checkedDepositTargets(db: Db, sheets: ParsedSheet[], requested?: Record<string, DepositTarget>): Record<string, DepositTarget> {
  const targets = resolveDepositTargets(db, sheets, requested);
  const existing = listDeposits(db);
  const ids = new Set(existing.map((d) => d.deposit.id));
  const names = new Set(existing.map((d) => keyOf(d.deposit.name)));
  const owners = new Set<string>();
  const sumOwners = new Set<number>();
  for (const target of Object.values(targets)) {
    if ('depositIds' in target) {
      // Eine Summe darf jedes Festgeld nur einmal haben; als eigene Zeile ist dasselbe Festgeld erlaubt.
      for (const id of target.depositIds) {
        if (!ids.has(id)) throw new NotFoundError('Das Festgeld wurde nicht gefunden.');
        if (sumOwners.has(id)) throw new DuplicateNameError('Zwei Festgeld-Namen zeigen auf dasselbe Festgeld.', 'deposit');
        sumOwners.add(id);
      }
      continue;
    }
    if (!('depositId' in target) && !('create' in target)) continue;
    if ('depositId' in target) {
      if (!ids.has(target.depositId)) throw new NotFoundError('Das Festgeld wurde nicht gefunden.');
      if (owners.has(`id:${target.depositId}`)) throw new DuplicateNameError('Zwei Festgeld-Namen zeigen auf dasselbe Festgeld.', 'deposit');
      owners.add(`id:${target.depositId}`);
    } else {
      const key = keyOf(target.create.name);
      if (names.has(key)) throw new DuplicateNameError('Ein Festgeld mit diesem Namen gibt es bereits.', 'deposit');
      if (owners.has(`new:${key}`)) throw new DuplicateNameError('Zwei neue Festgelder haben denselben Namen.', 'deposit');
      owners.add(`new:${key}`);
    }
  }
  return targets;
}

/**
 * Festgeld-Einträge mit einem Tagesgeld als Ziel werden zu Kontoständen dieses Kontos. Steht der Name im selben
 * Blatt schon in der Kontostandkontrolle, gilt deren Stand.
 */
function routeSavings(
  db: Db, sheets: ParsedSheet[], targets: Record<string, DepositTarget>,
): { sheets: ParsedSheet[]; banks: Record<string, BankTarget> } {
  const byName = new Map(Object.entries(targets).map(([name, target]) => [keyOf(name), target]));
  const banks: Record<string, BankTarget> = {};
  const bankFor = (name: string, target: DepositTarget): BankTarget | null => {
    if ('savingsAccountId' in target) {
      if (!isInterestBearing(getBankAccount(db, target.savingsAccountId))) {
        throw new InvalidDepositError('The target is not a savings account.');
      }
      return { bankAccountId: target.savingsAccountId };
    }
    if (!('createSavings' in target)) return null;
    const existing = findBankAccountByExcelName(db, name);
    if (existing === null) return { create: { name: name.trim(), account: null, kind: 'savings' } };
    if (!isInterestBearing(existing)) throw new DuplicateNameError('A bank account with this name already exists.', 'bank_account');
    return { bankAccountId: existing.id };
  };
  const routed = sheets.map((sheet) => {
    if (sheet.deposits === null) return sheet;
    const known = new Set((sheet.balances ?? []).map((b) => keyOf(b.name)));
    const moved: ParsedSheet['deposits'] = [];
    const kept = sheet.deposits.filter((entry) => {
      const bank = bankFor(entry.name, byName.get(keyOf(entry.name)) ?? { skip: true });
      if (bank === null) return true;
      if (!known.has(keyOf(entry.name))) {
        banks[entry.name] = bank;
        moved.push(entry);
      }
      return false;
    });
    return { ...sheet, deposits: kept, balances: moved.length === 0 ? sheet.balances : [...(sheet.balances ?? []), ...moved] };
  });
  return { sheets: routed, banks };
}

export function planImport(
  db: Db, req: Pick<CommitRequest, 'sheets' | 'workbook' | 'columns' | 'accounts' | 'bankAccounts' | 'deposits'>,
): Plan {
  const selected = selectSheets(req.workbook, req.sheets);
  const ctx = buildMappingContext(db, req.workbook, req);
  const deposits = checkedDepositTargets(db, selected, req.deposits);
  const savings = routeSavings(db, selected, deposits);
  const sheets = savings.sheets;
  const banks = resolveBankTargets(db, sheets, { ...req.bankAccounts, ...savings.banks });
  assertDistinctBanks(banks);
  const depositRows = reconcileDeposits(db, sheets, deposits);
  const diffs = sheets.map((sheet, index) => {
    const diff = reconcileSheet(db, sheet, sheet.month!, ctx, banks);
    // Ein Blatt ohne eigene Kontostandkontrolle sagt nichts über fehlende Konten.
    const balances = selected[index]!.balances === null
      ? diff.balances.filter((row) => row.status !== 'missing_in_excel')
      : diff.balances;
    return { ...diff, balances, deposits: depositRows.get(sheet.name) ?? [] };
  });
  return { ctx, diffs, sheets, banks, deposits };
}

export function previewImport(db: Db, req: Omit<CommitRequest, 'decisions' | 'data' | 'fileName'>): SheetDiff[] {
  return planImport(db, req).diffs;
}

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Id eines in diesem Import angelegten Kontos; Groß-/Kleinschreibung zählt nicht. */
function newAccountId(accountIds: Map<string, number>, name: string): number | undefined {
  return [...accountIds].find(([key]) => sameText(key.slice('new:'.length), name))?.[1];
}

/** Legt angeforderte Kategorien und Konten an und liefert die Ids je `new:`-Schlüssel. */
function createTargets(db: Db, ctx: MappingContext): { categoryIds: Map<string, number>; accountIds: Map<string, number> } {
  const categoryIds = new Map<string, number>();
  for (const target of ctx.columns.values()) {
    if (!('create' in target)) continue;
    const { main, sub, kind } = target.create;
    const key = `new:${main}/${sub}`;
    if (categoryIds.has(key)) continue;
    const top = listCategories(db).find((node) => sameText(node.name, main));
    const parentId = top?.id ?? createCategory(db, { name: main, parentId: null, kind }).id;
    const existingSub = (top?.children ?? []).find((c) => sameText(c.name, sub));
    categoryIds.set(key, existingSub?.id ?? createCategory(db, { name: sub, parentId, kind }).id);
  }

  const accountIds = new Map<string, number>();
  for (const target of ctx.accounts.values()) {
    if ('accountId' in target) continue;
    const { name } = target.create;
    // Ein vorhandenes Konto wird nicht still übernommen: createAccount meldet DuplicateNameError.
    accountIds.set(`new:${name}`, newAccountId(accountIds, name) ?? createAccount(db, name).id);
  }
  return { categoryIds, accountIds };
}

/** Ersetzt `new:`-Schlüssel durch die angelegten Ids; Verweise auf neue Kategorien werden mit umgeschrieben. */
function resolveCanon(canon: CanonRow, categoryIds: Map<string, number>, accountIds: Map<string, number>): CanonRow {
  const categoryOf = (key: CategoryKey): CategoryKey => (typeof key === 'string' ? categoryIds.get(key) ?? key : key);
  const relink = (link: string | null): string | null => {
    if (link === null) return null;
    const cut = link.indexOf('#', link.indexOf('#') + 1);
    const categoryPart = link.slice(cut + 1);
    if (!categoryPart.startsWith('new:')) return link;
    return `${link.slice(0, cut + 1)}${categoryIds.get(categoryPart) ?? categoryPart}`;
  };
  return {
    text: canon.text,
    account: typeof canon.account === 'string' ? accountIds.get(canon.account) ?? canon.account : canon.account,
    totalCents: canon.totalCents,
    lines: canon.lines.map((line): CanonLine => ({
      category: categoryOf(line.category),
      cents: line.cents,
      expression: line.expression,
      link: relink(line.link),
    })),
  };
}

/** Eingabe aus der App-Buchung; Teilzeilen behalten ihre Ids und Verknüpfungen. */
export function inputFromTransaction(tx: Transaction): TransactionInput {
  return {
    date: tx.date,
    dateIsEstimated: tx.dateIsEstimated,
    accountId: tx.accountId,
    text: tx.text,
    note: tx.note,
    totalCents: tx.totalCents,
    lines: tx.lines.map((line): LineInput => ({
      id: line.id,
      categoryId: line.categoryId,
      ...(line.linkedLineId !== null
        ? { linkedLineId: line.linkedLineId }
        : line.expression !== null ? { expression: line.expression } : { amountCents: line.amountCents }),
    })),
  };
}

function parseLink(link: string | null): { month: string; excelNr: number; categoryId: number } | null {
  if (link === null) return null;
  const [month, nr, categoryId] = link.split('#');
  return { month: month!, excelNr: Number(nr), categoryId: Number(categoryId) };
}

/** Eingabe aus der Excel-Zeile: Datum, Notiz und Teilzeilen-Ids kommen aus der bestehenden Buchung, falls vorhanden. */
function inputFromExcel(canon: CanonRow, month: string, existing: Transaction | null): TransactionInput {
  const lines: LineInput[] = canon.lines.map((line, index): LineInput => {
    const isRest = canon.totalCents !== null && index === 0;
    const amount: Pick<LineInput, 'amountCents' | 'expression'> = isRest
      ? { amountCents: 0 }
      : line.expression !== null ? { expression: line.expression } : { amountCents: line.cents };
    const link = parseLink(line.link);
    return { categoryId: line.category as number | null, ...amount, ...(link ? { linkRef: link } : {}) };
  });
  if (existing) {
    const used = new Set<number>();
    for (const line of lines) {
      const match = existing.lines.find((l) => !used.has(l.id) && l.categoryId === line.categoryId);
      if (match) {
        used.add(match.id);
        line.id = match.id;
      }
    }
  }
  return {
    date: existing ? existing.date : `${month}-01`,
    dateIsEstimated: existing ? existing.dateIsEstimated : true,
    accountId: canon.account as number,
    text: canon.text,
    note: existing?.note,
    totalCents: canon.totalCents,
    lines,
  };
}

/** Konto-Id zu einem Kontonamen (null = ohne Konto) aus Zuordnung oder neu angelegt. */
function accountIdOf(ctx: MappingContext, created: Map<string, number>, name: string | null): number {
  const target = ctx.accounts.get(name);
  if (target === undefined) throw new NotFoundError('Das Konto fehlt in der Zuordnung.');
  return 'accountId' in target ? target.accountId : created.get(`new:${target.create.name}`)!;
}

const isLinkAction = (action: RowAction | null): action is LinkAction => typeof action === 'string' && action.startsWith('link:');
const linkIdOf = (action: LinkAction): number => Number(action.slice('link:'.length));

export function actionOf(
  row: { key: string; defaultAction: RowAction | null; allowed: DiffAction[]; links?: { transactionId: number }[] },
  decisions: Record<string, RowAction>,
): RowAction {
  const action = decisions[row.key] ?? row.defaultAction;
  if (isLinkAction(action)) {
    // Nur Buchungen aus der Vorschau dieser Zeile sind erlaubt.
    if (!row.links?.some((link) => link.transactionId === linkIdOf(action))) {
      throw new UnresolvedConflictsError('Die verknüpfte Buchung passt nicht zur Zeile. Bitte die Vorschau neu laden.');
    }
    return action;
  }
  if (action === null || !row.allowed.includes(action)) {
    throw new UnresolvedConflictsError('Für diese Zeile fehlt eine gültige Entscheidung.');
  }
  return action;
}

type DepositAction = { row: DepositDiffRow; action: RowAction; month: string };

const sortedIds = (ids: number[]): number[] => [...ids].sort((x, y) => x - y);

/**
 * Prüft vor der Sicherung, was der Import an Festgeldern schreiben würde: Stände nach der Regel von
 * assertCents und neue Namen nach normalizeName. Die Fehler nennen weder Namen noch Beträge.
 */
function checkDepositWrites(actions: DepositAction[], targets: Record<string, DepositTarget>, assignments: Record<string, number>): void {
  for (const { row, action } of actions) {
    const writes = (action === 'add' || action === 'take_excel' || (action === 'keep_app' && !row.outside)) && row.excel !== null;
    if (writes) {
      const cents = row.excel!.cents;
      if (!Number.isInteger(cents) || cents < 0 || cents > MAX_ABS_CENTS) {
        throw new InvalidDepositError('Ein Festgeld-Stand im Import ist ungültig.');
      }
    }
    if (row.parts !== undefined && action === 'take_excel' && row.status !== 'unchanged') sumChoiceOf(row, assignments);
  }
  for (const target of Object.values(targets)) {
    if (!('create' in target)) continue;
    if (target.create.terms) assertTerms(target.create.terms);
    try {
      normalizeName(target.create.name);
    } catch {
      throw new InvalidDepositError('Ein neuer Festgeld-Name im Import ist ungültig (1 bis 60 Zeichen).');
    }
  }
}

/** Teilen geht nur bei neuen Zeilen mit einer Teilzeile ohne Verweise; die Teile ergeben den Zeilenbetrag. */
function assertSplittable(row: DiffRow, diffs: SheetDiff[], parts: readonly SplitPart[]): void {
  const line = row.excel?.lines[0];
  const prefix = `${row.month}#${row.excelNr}#`;
  const referred = diffs.some((d) => d.rows.some((other) => other.excel?.lines.some((l) => l.link?.startsWith(prefix))));
  if (row.status !== 'new' || row.excel?.lines.length !== 1 || row.excel.totalCents !== null || !line || line.link !== null || referred) {
    throw new UnresolvedConflictsError('Diese Zeile lässt sich nicht aufteilen.');
  }
  if (parts.length < 2 || parts.reduce((sum, p) => sum + p.cents, 0) !== line.cents) {
    throw new UnresolvedConflictsError('Die Teilbeträge ergeben nicht den Betrag der Zeile.');
  }
}

const lastDayOf = (month: string): string => {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
};

/** Außerhalb der Laufzeit oder nach dem Beenden: dort schreibt ein unveränderter Wert nichts. */
const outsideTerm = (data: DepositData, month: string): boolean => {
  const { terms } = data.deposit;
  const close = closeDateOf(data);
  return (terms !== null && month < monthOf(terms.start)) || (close !== null && month >= monthOf(close));
};

/**
 * Festgeld-Operationen eines Imports: neue Festgelder, Aliase, Stände und Beenden.
 * Reihenfolge: Anlegen, Aliase, Stände nach Monat, Beenden.
 */
function depositOpsOf(
  db: Db, plan: Plan, allActions: DepositAction[], assignments: Record<string, number>, kinds: Record<string, StandKind> = {},
): { ops: DepositOp[]; count: number } {
  const existing = new Map(listDeposits(db).map((d) => [d.deposit.id, d]));
  // Summenzeilen schreiben über sumOpsOf; hier bleiben die Zeilen eines einzelnen Festgelds.
  const actions = allActions.filter(({ row }) => row.parts === undefined);
  const targetOf = (name: string): DepositTarget | undefined => {
    const hit = Object.keys(plan.deposits).find((key) => keyOf(key) === keyOf(name));
    return hit === undefined ? undefined : plan.deposits[hit];
  };

  // Neue Festgelder mit mindestens einer Zeile `add`; Ids fortlaufend ab nextDepositId.
  const createOps: DepositOp[] = [];
  const createdIds = new Map<string, number>();   // keyOf(Name) → Id
  let nextId = nextDepositId(db);
  for (const { row, action } of actions) {
    if (row.depositId !== null || action !== 'add') continue;
    const target = targetOf(row.name);
    if (target === undefined || !('create' in target)) continue;
    const key = keyOf(target.create.name);
    if (createdIds.has(key)) continue;
    createdIds.set(key, nextId);
    createOps.push({ type: 'saveDeposit', depositId: nextId, name: target.create.name, terms: target.create.terms ?? null, closedOn: null });
    nextId++;
  }

  const idOf = (row: DepositDiffRow): number | null => {
    if (row.depositId !== null) return row.depositId;
    const target = targetOf(row.name);
    const key = target !== undefined && 'create' in target ? keyOf(target.create.name) : keyOf(row.name);
    return createdIds.get(key) ?? null;
  };

  // Excel-Name weicht vom Festgeld-Namen ab: Alias, damit der nächste Import dasselbe Festgeld findet.
  const aliasOps: DepositOp[] = [];
  for (const [excelName, target] of Object.entries(plan.deposits)) {
    if ('depositIds' in target) {
      const saved = (db.prepare('SELECT deposit_id FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE')
        .all(excelName) as { deposit_id: number }[]).map((r) => r.deposit_id);
      if (sortedIds(saved).join(',') !== sortedIds(target.depositIds).join(',')) {
        aliasOps.push({ type: 'setDepositAliases', name: excelName, depositIds: sortedIds(target.depositIds) });
      }
      continue;
    }
    if (!('depositId' in target) && !('create' in target)) continue;
    // Ein geteilter Excel-Name (mindestens zwei Ziele) wird auf genau dieses Festgeld gesetzt, auch bei gleichem Namen.
    const shared = (db.prepare('SELECT COUNT(*) AS n FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE')
      .get(excelName) as { n: number }).n >= 2;
    if ('depositId' in target) {
      if (shared) {
        aliasOps.push({ type: 'setDepositAliases', name: excelName, depositIds: [target.depositId] });
        continue;
      }
      const name = existing.get(target.depositId)!.deposit.name;
      if (keyOf(excelName) !== keyOf(name) && findDepositByExcelName(db, excelName)?.id !== target.depositId) {
        aliasOps.push({ type: 'setDepositAlias', depositId: target.depositId, name: excelName });
      }
      continue;
    }
    const id = createdIds.get(keyOf(target.create.name));
    if (id !== undefined && shared) {
      aliasOps.push({ type: 'setDepositAliases', name: excelName, depositIds: [id] });
    } else if (id !== undefined && keyOf(excelName) !== keyOf(target.create.name)) {
      aliasOps.push({ type: 'setDepositAlias', depositId: id, name: excelName });
    }
  }

  const sumActions = allActions.filter(({ row }) => row.parts !== undefined);
  const carried = carriedOf(sumActions, assignments);

  // Stände: nach Monat. Ein unveränderter berechneter Stand wird nur geschrieben, wenn der Import
  // dasselbe Festgeld in einem früheren Monat schreibt oder der Excel-Wert einen Ausdruck hat.
  const standOps: DepositOp[] = [];
  const endOps: DepositOp[] = [];
  const written = new Set<number>();
  let count = 0;
  const sorted = [...actions].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  for (const { row, action, month } of sorted) {
    const id = idOf(row);
    if (action === 'end') {
      if (id === null) continue;
      const data = existing.get(id);
      endOps.push({
        type: 'saveDeposit', depositId: id, name: data?.deposit.name ?? row.name,
        terms: data?.deposit.terms ?? null, closedOn: lastDayOf(month),
      });
      count++;
      continue;
    }
    if (id === null) continue;
    if (action === 'keep_app') {
      // Außerhalb der Laufzeit bleibt der Excel-Wert ungeschrieben, nur der Hinweis ist sichtbar.
      if (row.outside) continue;
      const stand = existing.get(id)?.stands.find((s) => s.month === month);
      standOps.push({
        type: 'setDepositStand', depositId: id, month, value: stand?.value ?? null, source: stand?.source ?? 'manual', excel: row.excel,
      });
      continue;
    }
    if (action !== 'add' && action !== 'take_excel') continue;
    const excel = row.excel!;
    if (row.status === 'unchanged') {
      const data = existing.get(id);
      const computed = !(data?.stands.some((s) => s.month === month && s.value !== null) ?? false);
      const outside = data !== undefined && outsideTerm(data, month);
      // Eine Differenz aus einer Summe im früheren Monat hebt den berechneten Stand an: der Excel-Wert setzt ihn zurück.
      const carriedFrom = carried.get(id);
      const carry = carriedFrom !== undefined && carriedFrom < month;
      if (!computed || outside || (!written.has(id) && excel.expression === null && !carry)) continue;
    } else {
      count++;
    }
    standOps.push({ type: 'setDepositStand', depositId: id, month, value: excel, source: 'excel', excel,
      kind: row.diffCents === undefined ? null : kinds[row.key] ?? row.suggested ?? null });
    written.add(id);
  }
  const sums = sumOpsOf(db, sumActions, assignments, kinds);
  return { ops: [...createOps, ...aliasOps, ...standOps, ...endOps, ...sums.ops], count: count + sums.count };
}

export function commitImport(db: Db, history: LedgerHistory, backup: () => string, req: CommitRequest): CommitResult {
  // 1. Abgleich und Entscheidungen prüfen, bevor etwas geschrieben wird.
  const plan = planImport(db, req);
  const actions = plan.diffs.flatMap((diff) => diff.rows.map((row) => ({ row, action: actionOf(row, req.decisions), sheet: diff.sheet })));
  const linkIds = actions.flatMap(({ action }) => (isLinkAction(action) ? [linkIdOf(action)] : []));
  if (new Set(linkIds).size !== linkIds.length) {
    throw new UnresolvedConflictsError('Dieselbe Buchung ist zweimal verknüpft.');
  }
  const balanceActions = plan.diffs.flatMap((diff) => diff.balances.map((row) => ({ row, action: actionOf(row, req.decisions), month: diff.month })));
  const depositActions: DepositAction[] = plan.diffs.flatMap((diff) => diff.deposits.map((row) => ({ row, action: actionOf(row, req.decisions), month: diff.month })));

  checkDepositWrites(depositActions, plan.deposits, req.depositAssignments ?? {});
  const portfolio = planPortfolio(db, req);
  assertPortfolioReady(portfolio);

  // 2. Sicherung vor jeder Übernahme.
  const backupFile = backup();

  // Alles oder nichts: scheitert das Schreiben, bleiben keine Konten stehen und der Import lässt sich wiederholen.
  return db.transaction((): CommitResult => {
    // 3. Kategorien, Konten, Bankkonten, Aliase, Zuordnungen und Datei.
    const { categoryIds, accountIds, bankIds } = (() => {
      const targets = createTargets(db, plan.ctx);
      const labelMappings: { label: string; categoryId: number }[] = [];
      for (const [label, target] of plan.ctx.columns) {
        if ('skip' in target) continue;
        const categoryId = 'categoryId' in target ? target.categoryId : targets.categoryIds.get(`new:${target.create.main}/${target.create.sub}`)!;
        labelMappings.push({ label, categoryId });
      }
      saveColumnMappings(db, labelMappings);

      // Ein neues Ledger-Konto für ein Bankkonto: `new:`-Schlüssel aus den Konto-Zielen, sonst jetzt angelegt.
      const ledgerIdOf = (account: number | `new:${string}` | null): number | null => {
        if (account === null || typeof account === 'number') return account;
        const known = newAccountId(targets.accountIds, account.slice('new:'.length));
        if (known !== undefined) return known;
        const id = createAccount(db, account.slice('new:'.length)).id;
        targets.accountIds.set(account, id);
        return id;
      };

      const bankIds = new Map<string, number>();   // Excel-Kontoname (ohne Groß/Klein) → Bankkonto-Id
      for (const [name, target] of Object.entries(plan.banks)) {
        // Andere Schreibweise desselben Excel-Namens: das Bankkonto gibt es schon.
        if ('skip' in target || bankIds.has(keyOf(name))) continue;
        let bankAccountId: number;
        if ('bankAccountId' in target) {
          bankAccountId = target.bankAccountId;
        } else {
          bankAccountId = createBankAccount(db, {
            name: target.create.name, accountId: ledgerIdOf(target.create.account), kind: target.create.kind,
          }).id;
        }
        const bank = db.prepare('SELECT name FROM bank_accounts WHERE id = ?').get(bankAccountId) as { name: string } | undefined;
        if (!bank) throw new NotFoundError('Das Bankkonto wurde nicht gefunden.');
        // Ein anderer Excel-Name bekommt einen Alias, damit der nächste Import dasselbe Bankkonto findet.
        if (keyOf(bank.name) !== keyOf(name)) saveBankAlias(db, name, bankAccountId);
        bankIds.set(keyOf(name), bankAccountId);
      }

      const imported = new Date().toISOString();
      db.prepare('INSERT INTO import_files (file_name, sha256, imported_at, content) VALUES (?, ?, ?, ?)')
        .run(req.fileName, req.workbook.sha256, imported, Buffer.from(req.data));
      db.prepare(
        `DELETE FROM import_files WHERE file_name = ? AND id NOT IN (
           SELECT id FROM import_files WHERE file_name = ? ORDER BY imported_at DESC, id DESC LIMIT 3)`,
      ).run(req.fileName, req.fileName);
      return { ...targets, bankIds };
    })();

    // 4. Buchungen, Stände und Eröffnungen als ein Undo-Schritt.
    // Abgeleitete Anfangswerte (Verweis auf die Monatsübersicht) nur in ein leeres Buch, und dann nur der früheste.
    const hadOpenings = (db.prepare(
      'SELECT (SELECT count(*) FROM opening_totals) + (SELECT count(*) FROM opening_split) AS n',
    ).get() as { n: number }).n > 0;
    const derived = plan.sheets
      .filter((sheet) => sheet.opening?.derived)
      .sort((a, b) => (a.month ?? '').localeCompare(b.month ?? ''));
    const earliestDerived = !hadOpenings && derived[0] && derived[0].opening!.cents !== 0 ? derived[0] : null;

    const stateOps: StateOp[] = [];
    for (const sheet of plan.sheets) {
      if (!sheet.opening) continue;
      if (sheet.opening.derived && sheet !== earliestDerived) continue;
      stateOps.push({
        type: 'setOpeningTotal',
        month: sheet.month!,
        cents: sheet.opening.cents,
        accountId: accountIdOf(plan.ctx, accountIds, sheet.opening.account),
      });
    }

    let balances = 0;
    for (const { row, action, month } of balanceActions) {
      const bankAccountId = row.bankAccountId ?? bankIds.get(keyOf(row.name)) ?? null;
      if (bankAccountId === null) throw new NotFoundError('Das Bankkonto fehlt.');
      switch (action) {
        case 'add':
        case 'take_excel':
          stateOps.push({ type: 'setBalance', bankAccountId, month, value: row.excel, source: 'excel', excel: row.excel });
          balances++;
          break;
        case 'keep_app': {
          // Nur der Excel-Zustand ändert sich; der Wert in der App bleibt samt Herkunft.
          const source = (db.prepare('SELECT source FROM balance_checks WHERE bank_account_id = ? AND month = ?')
            .get(bankAccountId, month) as { source: BalanceSource } | undefined)?.source ?? 'manual';
          stateOps.push({ type: 'setBalance', bankAccountId, month, value: row.app, source, excel: row.excel });
          break;
        }
        case 'delete':
          stateOps.push({ type: 'setBalance', bankAccountId, month, value: null, source: 'manual', excel: null });
          balances++;
          break;
        default:
          break;
      }
    }

    const ops: LedgerOp[] = [];
    const counts = { created: 0, updated: 0, deleted: 0, ignored: 0, skipped: 0 };
    // Index unter den Creates des Batches je Abgleichszeile, für Verweise aus dem Depot.
    const creates = new Map<string, number>();
    let createCount = 0;
    for (const { row, action, sheet } of actions) {
      const excel = row.excel ? resolveCanon(row.excel, categoryIds, accountIds) : null;
      const lastImported = excel ? canonKey(excel) : '';
      const source = excel && row.excelNr !== null
        ? { fileName: req.fileName, sheetName: sheet, month: row.month, excelNr: row.excelNr, lastImported }
        : undefined;
      // Verknüpfung wirkt wie take_excel auf die gewählte Buchung.
      const existing = isLinkAction(action)
        ? getTransaction(db, linkIdOf(action))
        : row.transactionId !== null ? getTransaction(db, row.transactionId) : null;
      const kind: DiffAction = isLinkAction(action) ? 'take_excel' : action;

      switch (kind) {
        case 'add': {
          // Bei einer offenen Korrektur entsteht trotz transactionId eine neue Buchung.
          creates.set(row.key, createCount);
          const input = inputFromExcel(excel!, row.month, null);
          const parts = req.splits?.[row.key];
          if (parts === undefined) {
            ops.push({ type: 'create', source, input });
            createCount++;
            counts.created++;
            break;
          }
          assertSplittable(row, plan.diffs, parts);
          parts.forEach((part, i) => {
            const categoryId = part.categoryId === undefined ? input.lines[0]!.categoryId : part.categoryId;
            ops.push({
              type: 'create',
              source: i === 0 && source ? { ...source, split: true } : undefined,
              input: { ...input, text: part.text, lines: [{ categoryId, amountCents: part.cents }] },
            });
            createCount++;
            counts.created++;
          });
          break;
        }
        case 'take_excel':
          // Die volle Zeile liegt danach wieder auf einer Buchung.
          ops.push({ type: 'update', id: existing!.id, source: source && { ...source, split: false }, input: inputFromExcel(excel!, row.month, existing) });
          counts.updated++;
          break;
        case 'keep_app':
          ops.push({ type: 'update', id: existing!.id, source, input: inputFromTransaction(existing!) });
          counts.updated++;
          break;
        case 'ignore':
          ops.push({ type: 'tombstone', month: row.month, excelNr: row.excelNr!, lastImported });
          counts.ignored++;
          break;
        case 'delete':
          ops.push({ type: 'delete', id: existing!.id });
          counts.deleted++;
          break;
        case 'skip':
        case 'keep':
          counts.skipped++;
          break;
      }
    }
    const depositPlan = depositOpsOf(db, plan, depositActions, req.depositAssignments ?? {}, req.depositKinds);
    const portfolioPlan = portfolioOpsOf(db, portfolio, creates);
    const result = history.apply([...ops, ...stateOps, ...depositPlan.ops, ...portfolioPlan.ops]);

    return {
      created: result.created.length,
      updated: result.updated.length,
      deleted: result.deleted.length,
      ignored: counts.ignored,
      skipped: counts.skipped,
      balances,
      deposits: depositPlan.count,
      trades: portfolioPlan.trades,
      prices: portfolioPlan.prices,
      backupFile,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
    };
  })();
}
