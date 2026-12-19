import type { Db } from '../db/database';
import { listCategories } from '../ledger/categories';
import { LABELS } from './labels';
import type { ExportColumn, ExportLanguage } from './types';

/**
 * Spalten des Monatsblatts: Kinder je Hauptkategorie (bzw. die Hauptkategorie selbst ohne Kinder),
 * danach benutzte Ids ohne eigene Spalte (zählt als `extra`), zuletzt „Ohne Kategorie“.
 */
export function exportColumns(
  db: Db,
  usedCategoryIds: ReadonlySet<number | null>,
  language: ExportLanguage,
): { columns: ExportColumn[]; extra: number } {
  const tops = listCategories(db);
  const columns: ExportColumn[] = [];
  for (const top of tops) {
    if (top.children.length === 0) {
      columns.push({ categoryId: top.id, main: '', sub: top.name });
    } else {
      for (const child of top.children) columns.push({ categoryId: child.id, main: top.name, sub: child.name });
    }
  }
  const placed = new Set<number>(columns.map((c) => c.categoryId).filter((id): id is number => id !== null));
  const names = new Map<number, string>();
  for (const top of tops) {
    names.set(top.id, top.name);
    for (const child of top.children) names.set(child.id, child.name);
  }
  let extra = 0;
  for (const top of tops) {
    if (usedCategoryIds.has(top.id) && !placed.has(top.id) && top.children.length > 0) {
      columns.push({ categoryId: top.id, main: '', sub: top.name });
      placed.add(top.id);
      extra++;
    }
  }
  for (const id of usedCategoryIds) {
    if (id === null || placed.has(id)) continue;
    const name = names.get(id);
    if (name === undefined) continue;
    columns.push({ categoryId: id, main: '', sub: name });
    placed.add(id);
    extra++;
  }
  if (usedCategoryIds.has(null)) columns.push({ categoryId: null, main: '', sub: LABELS[language].uncategorized });
  return { columns, extra };
}
