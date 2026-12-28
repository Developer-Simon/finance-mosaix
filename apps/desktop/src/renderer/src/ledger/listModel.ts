import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { Account, CategoryNode, LedgerOp, Transaction, TransactionInput } from '@mosaix/core';
import { t, type MessageKey } from '../i18n';
import { categoryColorVar } from '../ui/categoryColors';

export type ListColumn = 'date' | 'account' | 'text' | 'category' | 'amount';

export const LIST_COLUMNS: readonly { id: ListColumn; titleKey: MessageKey; width: number }[] = [
  { id: 'date', titleKey: 'ledger.col.date', width: 84 },
  { id: 'account', titleKey: 'ledger.col.account', width: 120 },
  { id: 'text', titleKey: 'ledger.col.text', width: 220 },
  { id: 'category', titleKey: 'ledger.col.category', width: 220 },
  { id: 'amount', titleKey: 'ledger.col.amount', width: 110 },
];

/** Obergrenze für den Buchungstext, wie der Server sie prüft (Zeichen, nicht Bytes). */
export const MAX_TEXT_LENGTH = 200;

export interface Lookups { accounts: Account[]; categories: CategoryNode[]; month: string }
export interface CellValue {
  display: string;
  raw: string;
  tone: 'normal' | 'muted' | 'warning' | 'positive';
  pill?: { kind: 'category' | 'split' | 'missing'; colorVar: string | null };
}
export type EditResult = { op: LedgerOp } | { error: MessageKey; vars?: Record<string, string> } | { noop: true };

interface Candidate { id: number; path: string; name: string }

/** Kategorien, denen Buchungen zugeordnet werden: Unterkategorien, Hauptkategorien nur ohne Kinder. */
function candidates(categories: CategoryNode[]): Candidate[] {
  return categories.flatMap((top) =>
    top.children.length === 0
      ? [{ id: top.id, path: top.name, name: top.name }]
      : top.children.map((child) => ({ id: child.id, path: `${top.name} / ${child.name}`, name: child.name })),
  );
}

export function categoryPath(categoryId: number | null, categories: CategoryNode[]): string {
  if (categoryId === null) return '';
  const found = candidates(categories).find((c) => c.id === categoryId);
  if (found) return found.path;
  const top = categories.find((c) => c.id === categoryId);
  return top?.name ?? '';
}

export function resolveCategory(raw: string, categories: CategoryNode[]): number | null | undefined {
  const value = raw.trim();
  if (value === '') return null;
  const all = candidates(categories);
  const byPath = all.find((c) => c.path === value);
  if (byPath) return byPath.id;
  const lower = value.toLowerCase();
  const byName = all.filter((c) => c.name.toLowerCase() === lower);
  const only = byName.length === 1 ? byName[0] : undefined;
  return only?.id;
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function parseDateInput(raw: string, month: string): string | null {
  const value = raw.trim();
  const monthYear = Number(month.slice(0, 4));
  let year: number;
  let m: number;
  let d: number;

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const german = /^(\d{1,2})\.(\d{1,2})\.(?:(\d{2}|\d{4}))?$/.exec(value);
  if (iso) {
    year = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]);
  } else if (german) {
    d = Number(german[1]); m = Number(german[2]);
    const y = german[3];
    year = y === undefined ? monthYear : y.length === 2 ? 2000 + Number(y) : Number(y);
  } else {
    return null;
  }

  const check = new Date(Date.UTC(year, m - 1, d));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${year}-${pad(m)}-${pad(d)}`;
}

/** 2026-06-02 → 02.06.2026 */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

export function netCents(tx: Transaction): number {
  return tx.lines.reduce((sum, line) => sum + line.amountCents, 0);
}

export function listCell(tx: Transaction, col: ListColumn, lk: Lookups): CellValue {
  switch (col) {
    case 'date': {
      const [year, month, day] = tx.date.split('-');
      const raw = `${day}.${month}.${year}`;
      return tx.dateIsEstimated
        ? { display: `≈ ${day}.${month}.`, raw, tone: 'muted' }
        : { display: `${day}.${month}.`, raw, tone: 'normal' };
    }
    case 'account': {
      const name = lk.accounts.find((a) => a.id === tx.accountId)?.name ?? '';
      return { display: name, raw: name, tone: 'normal' };
    }
    case 'text':
      return { display: tx.text, raw: tx.text, tone: 'normal' };
    case 'category': {
      if (tx.totalCents !== null || tx.lines.length > 1) {
        return { display: t('ledger.split', { n: tx.lines.length }), raw: '', tone: 'normal', pill: { kind: 'split', colorVar: null } };
      }
      const categoryId = tx.lines[0]?.categoryId ?? null;
      const path = categoryPath(categoryId, lk.categories);
      if (path === '') return { display: t('ledger.missingCategory'), raw: '', tone: 'warning', pill: { kind: 'missing', colorVar: null } };
      return { display: path, raw: path, tone: 'normal', pill: { kind: 'category', colorVar: categoryColorVar(categoryId, lk.categories) } };
    }
    case 'amount': {
      const net = netCents(tx);
      const single = tx.lines.length === 1 ? tx.lines[0] : undefined;
      const raw = single?.expression ?? formatCents(net);
      return { display: formatCents(net), raw, tone: net > 0 ? 'positive' : 'normal' };
    }
  }
}

export function toInput(tx: Transaction): TransactionInput {
  return {
    date: tx.date,
    dateIsEstimated: tx.dateIsEstimated,
    accountId: tx.accountId,
    text: tx.text,
    note: tx.note,
    totalCents: tx.totalCents,
    lines: tx.lines.map((line) => ({
      id: line.id,
      categoryId: line.categoryId,
      // Mit Ausdruck lässt der Server den Betrag aus expression auswerten.
      amountCents: line.expression !== null ? undefined : line.amountCents,
      expression: line.expression,
      linkedLineId: line.linkedLineId,
    })),
  };
}

export function defaultDate(month: string, today: Date = new Date()): string {
  const current = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
  if (month === current) return `${current}-${pad(today.getDate())}`;
  return `${month}-01`;
}

function newDraft(lk: Lookups, defaults: { accountId: number }): TransactionInput {
  return {
    date: defaultDate(lk.month),
    dateIsEstimated: false,
    accountId: defaults.accountId,
    text: '',
    note: '',
    totalCents: null,
    lines: [{ categoryId: null, amountCents: 0 }],
  };
}

export function applyListEdit(
  tx: Transaction | null,
  col: ListColumn,
  raw: string,
  lk: Lookups,
  defaults: { accountId: number },
): EditResult {
  const value = raw.trim();
  if (tx !== null && listCell(tx, col, lk).raw === value) return { noop: true };
  if (tx === null && value === '' && (col === 'text' || col === 'category' || col === 'account')) {
    return { noop: true };
  }

  const input = tx !== null ? toInput(tx) : newDraft(lk, defaults);
  const line = input.lines[0];
  if (line === undefined) throw new Error('Buchung ohne Teilzeile');

  switch (col) {
    case 'date': {
      const date = parseDateInput(value, lk.month);
      if (date === null) return { error: 'ledger.error.date' };
      input.date = date;
      input.dateIsEstimated = false;
      break;
    }
    case 'account': {
      const account = lk.accounts.find((a) => a.name.toLowerCase() === value.toLowerCase());
      if (!account) return { error: 'ledger.error.account' };
      input.accountId = account.id;
      break;
    }
    case 'text':
      if ([...value].length > MAX_TEXT_LENGTH) return { error: 'ledger.error.textTooLong' };
      input.text = value;
      break;
    case 'category': {
      if (input.totalCents !== null) return { error: 'ledger.error.splitCategory' };
      const categoryId = resolveCategory(value, lk.categories);
      if (categoryId === undefined) return { error: 'ledger.error.category', vars: { name: value } };
      if (input.lines.length > 1) return { error: 'ledger.error.splitCategory' };
      line.categoryId = categoryId;
      break;
    }
    case 'amount': {
      if (input.totalCents !== null || input.lines.length > 1) return { error: 'ledger.error.splitAmount' };
      if (line.linkedLineId != null) return { error: 'ledger.error.linkedAmount' };
      if (value === '' && tx === null) return { noop: true };
      let parsed;
      try {
        parsed = parseAmountInput(value);
      } catch {
        return { error: 'ledger.error.amount' };
      }
      if (parsed.expression !== null) {
        line.expression = parsed.expression;
        line.amountCents = undefined;
      } else {
        line.expression = null;
        line.amountCents = parsed.cents;
      }
      break;
    }
  }

  return { op: tx !== null ? { type: 'update', id: tx.id, input } : { type: 'create', input } };
}
