import type { Db } from '../db/database';
import type { CategoryKind } from '../db/migrations';
import { findAccountByAlias, listAccounts } from '../ledger/accounts';
import { DEFAULT_ACCOUNT } from '../ledger/defaults';
import { listCategories } from '../ledger/categories';
import type { CategoryNode } from '../ledger/types';
import { normalizeLabel } from './sheet';
import type { ParsedSheet } from './types';

export type CategoryTarget = { categoryId: number } | { create: { main: string; sub: string; kind: CategoryKind } } | { skip: true };
export type AccountTarget = { accountId: number } | { create: { name: string } };
export interface ColumnProposal { label: string; main: string; sub: string; letters: string[]; target: CategoryTarget; source: 'saved' | 'name' | 'new' }
export interface AccountProposal { name: string | null; target: AccountTarget; source: 'name' | 'saved' | 'new' | 'default' }

const KIND_KEYWORDS: readonly { kind: CategoryKind; words: readonly string[] }[] = [
  { kind: 'transfer', words: ['bargeld', 'cash', 'darlehn', 'darlehen', 'loan', 'transfer', 'umbuchung'] },
  { kind: 'saving', words: ['invest', 'long-pos', 'sell', 'costs', 'spar', 'saving', 'depot', 'etf'] },
  { kind: 'income', words: ['gehalt', 'salary', 'einnahm', 'income', 'lohn', 'bonus'] },
];

const kindOfText = (text: string): CategoryKind | null => {
  const lower = text.toLowerCase();
  for (const { kind, words } of KIND_KEYWORDS) {
    if (words.some((word) => lower.includes(word))) return kind;
  }
  return null;
};

export function guessKind(main: string, sub: string): CategoryKind {
  return kindOfText(sub) ?? kindOfText(main) ?? 'expense';
}

const sameName = (a: string, b: string): boolean =>
  normalizeLabel(a).toLowerCase() === normalizeLabel(b).toLowerCase();

export function proposeColumns(db: Db, sheets: ParsedSheet[]): ColumnProposal[] {
  const saved = new Map(
    (db.prepare('SELECT source_label, category_id FROM category_mappings').all() as { source_label: string; category_id: number }[])
      .map((row) => [row.source_label, row.category_id]),
  );
  const tops = listCategories(db);
  const proposals = new Map<string, ColumnProposal>();

  for (const sheet of sheets) {
    for (const column of sheet.columns) {
      const existing = proposals.get(column.label);
      if (existing) {
        if (!existing.letters.includes(column.letter)) existing.letters.push(column.letter);
        continue;
      }
      proposals.set(column.label, {
        label: column.label, main: column.main, sub: column.sub, letters: [column.letter],
        ...columnTarget(column.label, column.main, column.sub, saved, tops),
      });
    }
  }
  return [...proposals.values()];
}

function columnTarget(
  label: string,
  main: string,
  sub: string,
  saved: Map<string, number>,
  tops: CategoryNode[],
): Pick<ColumnProposal, 'target' | 'source'> {
  const savedId = saved.get(label);
  if (savedId !== undefined) return { target: { categoryId: savedId }, source: 'saved' };

  const subMatches = (candidateTops: CategoryNode[]) =>
    candidateTops.flatMap((top) => top.children.filter((child) => sameName(child.name, sub)));

  if (main !== '') {
    const underMain = subMatches(tops.filter((top) => sameName(top.name, main)));
    if (underMain.length === 1) return { target: { categoryId: underMain[0]!.id }, source: 'name' };
  }
  const anywhere = subMatches(tops);
  if (anywhere.length === 1) return { target: { categoryId: anywhere[0]!.id }, source: 'name' };

  if (main === '') {
    const childless = tops.filter((top) => top.children.length === 0 && sameName(top.name, sub));
    if (childless.length === 1) return { target: { categoryId: childless[0]!.id }, source: 'name' };
  }

  return {
    target: { create: { main: main || 'Sonstiges', sub, kind: guessKind(main, sub) } },
    source: 'new',
  };
}

export function proposeAccounts(db: Db, sheets: ParsedSheet[]): AccountProposal[] {
  const accounts = listAccounts(db);
  const names: (string | null)[] = [];
  for (const sheet of sheets) {
    if (sheet.opening) names.push(sheet.opening.account);
    for (const row of sheet.rows) names.push(row.account);
  }

  const proposals: AccountProposal[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (name === null) {
      if (proposals.some((p) => p.name === null)) continue;
      const fallback = accounts.find((a) => !a.archived);
      proposals.push(fallback
        ? { name: null, target: { accountId: fallback.id }, source: 'default' }
        : { name: null, target: { create: { name: DEFAULT_ACCOUNT } }, source: 'default' });
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const match = accounts.find((a) => sameName(a.name, name));
    if (match) {
      proposals.push({ name, target: { accountId: match.id }, source: 'name' });
      continue;
    }
    // Über einen früheren Namen gefunden: das Konto wird wiederverwendet, nicht neu angelegt.
    const alias = findAccountByAlias(db, name);
    proposals.push(alias
      ? { name, target: { accountId: alias.id }, source: 'saved' }
      : { name, target: { create: { name } }, source: 'new' });
  }
  return proposals;
}

export function saveColumnMappings(db: Db, mappings: { label: string; categoryId: number }[]): void {
  const insert = db.prepare('INSERT OR REPLACE INTO category_mappings (source_label, category_id) VALUES (?, ?)');
  db.transaction(() => {
    for (const mapping of mappings) insert.run(mapping.label, mapping.categoryId);
  })();
}
