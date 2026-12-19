import type { Account, CategoryNode } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { CanonRow } from '../api/imports';
import { t } from '../i18n';
import { categoryPath } from '../ledger/listModel';

export interface RowSummary {
  text: string;
  account: string;
  category: string;
  /** Kategorie-ID der Zeile (nur bei einer bestehenden Einzelkategorie). */
  categoryId: number | null;
  /** true, wenn die Zeile eine Kategorie anlegt, die es noch nicht gibt. */
  newCategory: boolean;
  amount: string;
}

/** Anzeigetexte einer Zeile: Bezeichnung, Konto, Kategorie (Pfad, „Aufgeteilt (n)“ oder „neu: Main/Sub“) und Nettobetrag. */
export function rowSummary(
  row: CanonRow | null,
  lookups: { categories: CategoryNode[]; accounts: Account[] },
): RowSummary {
  if (row === null) return { text: '', account: '', category: '', categoryId: null, newCategory: false, amount: '' };

  const account = typeof row.account === 'number'
    ? (lookups.accounts.find((a) => a.id === row.account)?.name ?? '')
    : row.account.slice('new:'.length);

  let category: string;
  let categoryId: number | null = null;
  let newCategory = false;
  if (row.totalCents !== null) {
    category = t('import.split', { n: row.lines.length });
  } else {
    const key = row.lines[0]?.category ?? null;
    if (key === null) category = '';
    else if (typeof key === 'number') {
      category = categoryPath(key, lookups.categories);
      categoryId = key;
    } else {
      category = t('import.newCategory', { path: key.slice('new:'.length) });
      newCategory = true;
    }
  }

  const netto = row.lines.reduce((sum, line) => sum + line.cents, 0);
  return { text: row.text, account, category, categoryId, newCategory, amount: formatCents(netto) };
}
