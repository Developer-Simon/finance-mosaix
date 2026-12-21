import type { Db } from '../db/database';
import type { CategoryKind } from '../db/migrations';
import {
  CategoryInUseError, DuplicateNameError, InvalidCategoryError, InvalidNameError, NotFoundError,
} from '../errors';
import type { Category, CategoryNode } from './types';

interface CategoryRow { id: number; parent_id: number | null; name: string; kind: CategoryKind; sort_order: number }

const toCategory = (row: CategoryRow): Category => ({
  id: row.id, parentId: row.parent_id, name: row.name, kind: row.kind, sortOrder: row.sort_order,
});

function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 60) throw new InvalidNameError('Der Name muss 1 bis 60 Zeichen lang sein.');
  return trimmed;
}

function getRow(db: Db, id: number): CategoryRow {
  const row = db.prepare('SELECT id, parent_id, name, kind, sort_order FROM categories WHERE id = ?').get(id) as CategoryRow | undefined;
  if (!row) throw new NotFoundError('The category was not found.');
  return row;
}

function assertNameFree(db: Db, parentId: number | null, name: string, exceptId: number | null): void {
  const clash = db.prepare(
    'SELECT 1 FROM categories WHERE parent_id IS ? AND name = ? COLLATE NOCASE AND id IS NOT ?',
  ).get(parentId, name, exceptId);
  if (clash) throw new DuplicateNameError('A category with this name already exists on this level.');
}

export function listCategories(db: Db): CategoryNode[] {
  const rows = (db.prepare(
    'SELECT id, parent_id, name, kind, sort_order FROM categories ORDER BY sort_order, id',
  ).all() as CategoryRow[]).map(toCategory);
  return rows
    .filter((c) => c.parentId === null)
    .map((top) => ({ ...top, children: rows.filter((c) => c.parentId === top.id) }));
}

export function createCategory(db: Db, input: { name: string; parentId: number | null; kind?: CategoryKind }): Category {
  const name = normalizeName(input.name);
  let kind = input.kind;
  if (input.parentId !== null) {
    const parent = getRow(db, input.parentId);
    if (parent.parent_id !== null) throw new InvalidCategoryError('Categories can only have two levels.');
    kind ??= parent.kind;
  }
  kind ??= 'expense'; // a new main category without a stated kind is an expense
  assertNameFree(db, input.parentId, name, null);
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM categories WHERE parent_id IS ?')
    .get(input.parentId) as { m: number };
  const sortOrder = max.m + 1;
  const id = Number(db.prepare(
    'INSERT INTO categories (parent_id, name, kind, sort_order) VALUES (?, ?, ?, ?)',
  ).run(input.parentId, name, kind, sortOrder).lastInsertRowid);
  return { id, parentId: input.parentId, name, kind, sortOrder };
}

export function updateCategory(
  db: Db,
  id: number,
  patch: { name?: string; kind?: CategoryKind; sortOrder?: number },
): Category {
  const row = getRow(db, id);
  const name = patch.name === undefined ? row.name : normalizeName(patch.name);
  if (patch.name !== undefined) assertNameFree(db, row.parent_id, name, id);
  const kind = patch.kind ?? row.kind;
  const sortOrder = patch.sortOrder ?? row.sort_order;
  db.prepare('UPDATE categories SET name = ?, kind = ?, sort_order = ? WHERE id = ?').run(name, kind, sortOrder, id);
  return toCategory({ id, parent_id: row.parent_id, name, kind, sort_order: sortOrder });
}

export function mergeCategory(db: Db, sourceId: number, targetId: number): void {
  const source = getRow(db, sourceId);
  const target = getRow(db, targetId);
  const hasChildren = (id: number) =>
    (db.prepare('SELECT count(*) AS n FROM categories WHERE parent_id = ?').get(id) as { n: number }).n > 0;
  if (sourceId === targetId || hasChildren(sourceId) || (target.parent_id === null && hasChildren(targetId))) {
    throw new InvalidCategoryError('These categories cannot be merged.');
  }
  db.transaction(() => {
    db.prepare('UPDATE transaction_lines SET category_id = ? WHERE category_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE category_mappings SET category_id = ? WHERE category_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE suggestion_rules SET category_id = ? WHERE category_id = ?').run(targetId, sourceId);
    db.prepare('DELETE FROM categories WHERE id = ?').run(sourceId);
  })();
}

export function deleteCategory(db: Db, id: number): void {
  getRow(db, id);
  const children = (db.prepare('SELECT count(*) AS n FROM categories WHERE parent_id = ?').get(id) as { n: number }).n;
  const used = (db.prepare('SELECT count(*) AS n FROM transaction_lines WHERE category_id = ?').get(id) as { n: number }).n;
  if (children > 0 || used > 0) throw new CategoryInUseError('The category is still in use.');
  // Regeln ohne Text verlieren mit der Kategorie ihren Sinn und fallen weg; mit Text bleiben sie ohne Kategorie.
  db.transaction(() => {
    db.prepare('DELETE FROM suggestion_rules WHERE category_id = ? AND text IS NULL').run(id);
    db.prepare('UPDATE suggestion_rules SET category_id = NULL WHERE category_id = ?').run(id);
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  })();
}

export function categoryKindOf(db: Db, id: number): CategoryKind {
  return getRow(db, id).kind;
}
