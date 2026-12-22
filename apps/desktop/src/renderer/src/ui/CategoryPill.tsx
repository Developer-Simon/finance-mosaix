import type { CSSProperties } from 'react';
import type { CategoryNode } from '@mosaix/core';
import { categoryColorVar } from './categoryColors';

/** Kategorie-Chip in der Farbe der Hauptkategorie; `missing` markiert eine fehlende Kategorie. */
export function CategoryPill({ categoryId, label, tree, missing = false, className, style }: {
  categoryId: number | null;
  label: string;
  tree: CategoryNode[];
  missing?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const colorVar = missing ? null : categoryColorVar(categoryId, tree);
  const background = colorVar
    ? { background: `color-mix(in srgb, var(${colorVar}) 14%, transparent)` }
    : undefined;
  return (
    <span
      className={[missing ? 'chip none' : 'chip', className].filter(Boolean).join(' ')}
      style={background || style ? { ...background, ...style } : undefined}
    >
      {label}
    </span>
  );
}
