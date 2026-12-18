import type { Db } from '../db/database';
import type { CategoryKind } from '../db/migrations';

export const DEFAULT_ACCOUNT = 'Haushalt';

export const DEFAULT_CATEGORIES: readonly {
  name: string;
  kind: CategoryKind;
  children: readonly { name: string; kind: CategoryKind }[];
}[] = [
  { name: 'Einnahmen', kind: 'income', children: [
    { name: 'Gehalt', kind: 'income' }, { name: 'Einnahmen', kind: 'income' }, { name: 'Bargeld', kind: 'transfer' },
  ] },
  { name: 'Sicherheit und Bildung', kind: 'expense', children: [
    { name: 'Versicherung', kind: 'expense' }, { name: 'Behörden', kind: 'expense' },
    { name: 'Gesundheit', kind: 'expense' }, { name: 'Bildung/Beruf', kind: 'expense' },
  ] },
  { name: 'Investment', kind: 'saving', children: [
    { name: 'Costs', kind: 'saving' }, { name: 'Long-Pos', kind: 'saving' }, { name: 'Sell/+Profit', kind: 'saving' },
  ] },
  { name: 'Hobby und Freizeit', kind: 'expense', children: [
    { name: 'Hobby', kind: 'expense' }, { name: 'Gastro/Event', kind: 'expense' },
    { name: 'Abos', kind: 'expense' }, { name: 'Lifestyle', kind: 'expense' },
  ] },
  { name: 'Wohnen & Leben', kind: 'expense', children: [
    { name: 'Kosten', kind: 'expense' }, { name: 'Einrichtung', kind: 'expense' }, { name: 'Lebensmittel', kind: 'expense' },
  ] },
  { name: 'Mobilität', kind: 'expense', children: [
    { name: 'KFZ Betrieb', kind: 'expense' }, { name: 'KFZ Laden', kind: 'expense' }, { name: 'ÖPNV/Taxi', kind: 'expense' },
  ] },
  { name: 'Sonstiges', kind: 'expense', children: [
    { name: 'Geschenke', kind: 'expense' }, { name: 'Darlehn', kind: 'transfer' }, { name: 'Sonstiges', kind: 'expense' },
  ] },
];

/** Legt Standardkonto und -kategorien nur an, wenn beide Tabellen leer sind; sonst passiert nichts. */
export function seedDefaults(db: Db): void {
  const counts = db.prepare(
    'SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM categories) AS categories',
  ).get() as { accounts: number; categories: number };
  if (counts.accounts > 0 || counts.categories > 0) return;
  db.transaction(() => {
    db.prepare('INSERT INTO accounts (name) VALUES (?)').run(DEFAULT_ACCOUNT);
    const insertCategory = db.prepare(
      'INSERT INTO categories (parent_id, name, kind, sort_order) VALUES (?, ?, ?, ?)',
    );
    DEFAULT_CATEGORIES.forEach((top, index) => {
      const parentId = Number(insertCategory.run(null, top.name, top.kind, index).lastInsertRowid);
      top.children.forEach((child, childIndex) => {
        insertCategory.run(parentId, child.name, child.kind, childIndex);
      });
    });
  })();
}
