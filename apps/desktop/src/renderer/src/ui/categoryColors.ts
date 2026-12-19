import type { CategoryNode } from '@mosaix/core';

export const CATEGORY_COLOR_VARS = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'] as const;

/** Die Hauptkategorie zu einer Haupt- oder Unterkategorie; `null` ohne ID oder bei unbekannter ID. */
export function mainCategoryOf(categoryId: number | null, tree: CategoryNode[]): CategoryNode | null {
  if (categoryId === null) return null;
  return tree.find((main) => main.id === categoryId || main.children.some((child) => child.id === categoryId)) ?? null;
}

/** Farbvariable der Hauptkategorie nach Index in `tree`, reihum; `null` ohne Kategorie oder bei unbekannter ID. */
export function categoryColorVar(categoryId: number | null, tree: CategoryNode[]): string | null {
  const main = mainCategoryOf(categoryId, tree);
  if (!main) return null;
  const index = tree.indexOf(main);
  return CATEGORY_COLOR_VARS[index % CATEGORY_COLOR_VARS.length] ?? null;
}
