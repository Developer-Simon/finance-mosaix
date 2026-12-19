import type { CategoryNode } from '@mosaix/core';
import { categoryColorVar } from './categoryColors';

/** Kategorie-Chip in der Farbe der Hauptkategorie; `missing` markiert eine fehlende Kategorie. */
export function CategoryPill({ categoryId, label, tree, missing = false }: {
  categoryId: number | null;
  label: string;
  tree: CategoryNode[];
  missing?: boolean;
}) {
  const colorVar = missing ? null : categoryColorVar(categoryId, tree);
  const style = colorVar
    ? { background: `color-mix(in srgb, var(${colorVar}) 14%, transparent)` }
    : undefined;
  return (
    <span className={missing ? 'chip none' : 'chip'} style={style}>
      {label}
    </span>
  );
}
