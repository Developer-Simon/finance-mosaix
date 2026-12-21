import type { Db } from '../db/database';
import { InvalidCategoryError } from '../errors';
import { createCategory } from './categories';

// Kategorie für Umbuchungen zwischen eigenen Konten: vom Nutzer nicht festgelegt, daher als Name angelegt.
export const TRANSFER_CATEGORY = { key: 'transfer_category_id', name: 'Eigene Konten' } as const;

/** Gemerkte Kategorie-Id aus meta, nur solange die Kategorie existiert. Legt nichts an. */
export function rememberedCategoryId(db: Db, metaKey: string): number | null {
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?').get(metaKey) as { value: string } | undefined;
  if (!meta) return null;
  return db.prepare('SELECT 1 FROM categories WHERE id = ?').get(Number(meta.value)) ? Number(meta.value) : null;
}

/**
 * Kategorie für einen Zweck: die gemerkte Id, solange es sie gibt. Sonst `name` als Unterkategorie
 * von „Sonstiges“, wenn die Hauptkategorie Unterkategorien hat, sonst als Hauptkategorie. Die Id wird gemerkt.
 */
export function rememberedCategory(db: Db, metaKey: string, name: string): number {
  const remembered = rememberedCategoryId(db, metaKey);
  if (remembered !== null) return remembered;

  const sonstiges = db.prepare('SELECT id FROM categories WHERE parent_id IS NULL AND name = ? COLLATE NOCASE')
    .get('Sonstiges') as { id: number } | undefined;
  const hasChildren = sonstiges !== undefined && db.prepare('SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1').get(sonstiges.id);
  const parentId = hasChildren ? sonstiges!.id : null;

  const existing = db.prepare('SELECT id FROM categories WHERE parent_id IS ? AND name = ? COLLATE NOCASE')
    .get(parentId, name) as { id: number } | undefined;
  const id = existing?.id ?? createCategory(db, { name, parentId, kind: 'transfer' }).id;
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(metaKey, String(id));
  return id;
}

/** Merkt die Kategorie für Umbuchungen. Nur Kategorien der Art „transfer“ sind erlaubt. */
export function setTransferCategory(db: Db, categoryId: number): void {
  const row = db.prepare('SELECT kind FROM categories WHERE id = ?').get(categoryId) as { kind: string } | undefined;
  if (!row || row.kind !== 'transfer') throw new InvalidCategoryError('The transfer category must be of kind transfer.');
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(TRANSFER_CATEGORY.key, String(categoryId));
}
