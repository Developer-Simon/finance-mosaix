import type { Db } from '../db/database';
import { DuplicateNameError, InvalidRuleError, NotFoundError } from '../errors';
import { buildLearnedIndex, latestText, majorityCategory } from './learned';
import { isGeneric } from './keywords';
import { foldWords, normalizeParty } from './normalize';
import type { LearnedEntry, RuleInput, RuleOverview, SuggestionRule } from './types';

export type { LearnedEntry, RuleInput, RuleOverview, SuggestionRule } from './types';

interface RuleRow { id: number; kind: 'exact' | 'contains' | 'off'; pattern: string; normalized: string; text: string | null; category_id: number | null }

const toRule = (row: RuleRow): SuggestionRule => ({
  id: row.id, kind: row.kind as 'exact' | 'contains', pattern: row.pattern, text: row.text, categoryId: row.category_id,
});

/** Prüft eine Regel und liefert die gespeicherten Werte. Wirft InvalidRuleError oder NotFoundError. */
function validate(db: Db, input: RuleInput): { kind: 'exact' | 'contains'; pattern: string; normalized: string; text: string | null; categoryId: number | null } {
  if (input.kind !== 'exact' && input.kind !== 'contains') throw new InvalidRuleError('The rule kind is unknown.');
  const pattern = input.pattern.trim();
  // Festes Muster: ein Gegenparteischlüssel. Enthaltenes Wort: nur die Wörter, Satzzeichen zählen nicht.
  const normalized = input.kind === 'contains' ? foldWords(pattern) : normalizeParty(pattern);
  if (normalized === '' || (input.kind === 'exact' && isGeneric(normalized))) {
    throw new InvalidRuleError('The pattern needs a meaningful term.');
  }
  const text = input.text === null ? null : input.text.trim() || null;
  const categoryId = input.categoryId;
  if (text === null && categoryId === null) throw new InvalidRuleError('The rule needs a text or a category.');
  if (categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
    throw new NotFoundError('The category was not found.');
  }
  return { kind: input.kind, pattern, normalized, text, categoryId };
}

function assertFree(db: Db, kind: string, normalized: string, exceptId: number | null): void {
  const clash = db.prepare('SELECT 1 FROM suggestion_rules WHERE kind = ? AND normalized = ? AND id IS NOT ?')
    .get(kind, normalized, exceptId);
  if (clash) throw new DuplicateNameError('A rule with this pattern already exists.');
}

export function listSuggestionRules(db: Db): RuleOverview {
  const rows = db.prepare(
    'SELECT id, kind, pattern, normalized, text, category_id FROM suggestion_rules ORDER BY id',
  ).all() as RuleRow[];
  const rules = rows.filter((r) => r.kind !== 'off').map(toRule);
  const disabled = rows.filter((r) => r.kind === 'off').map((r) => ({ id: r.id, key: r.pattern }));
  // Feste Regeln und abgeschaltete Gegenparteien blenden den gelernten Eintrag aus.
  const hidden = new Set(rows.filter((r) => r.kind !== 'contains').map((r) => r.normalized));
  const learned: LearnedEntry[] = [...buildLearnedIndex(db).parties]
    .filter(([key]) => !hidden.has(key))
    .map(([key, bookings]) => {
      const { categoryId, mixed } = majorityCategory(bookings);
      return { key, text: latestText(bookings), categoryId, mixed, count: bookings.length };
    })
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { rules, learned, disabled };
}

export function createSuggestionRule(db: Db, input: RuleInput): SuggestionRule {
  const clean = validate(db, input);
  assertFree(db, clean.kind, clean.normalized, null);
  const id = Number(db.prepare(
    'INSERT INTO suggestion_rules (kind, pattern, normalized, text, category_id) VALUES (?, ?, ?, ?, ?)',
  ).run(clean.kind, clean.pattern, clean.normalized, clean.text, clean.categoryId).lastInsertRowid);
  return { id, kind: clean.kind, pattern: clean.pattern, text: clean.text, categoryId: clean.categoryId };
}

/** Ändert eine feste Regel (exact oder contains). Abgeschaltete Gegenparteien ändern sich nicht. */
export function updateSuggestionRule(db: Db, id: number, input: RuleInput): SuggestionRule {
  const row = db.prepare("SELECT kind FROM suggestion_rules WHERE id = ? AND kind <> 'off'").get(id);
  if (!row) throw new NotFoundError('The rule was not found.');
  const clean = validate(db, input);
  assertFree(db, clean.kind, clean.normalized, id);
  db.prepare('UPDATE suggestion_rules SET kind = ?, pattern = ?, normalized = ?, text = ?, category_id = ? WHERE id = ?')
    .run(clean.kind, clean.pattern, clean.normalized, clean.text, clean.categoryId, id);
  return { id, kind: clean.kind, pattern: clean.pattern, text: clean.text, categoryId: clean.categoryId };
}

/** Löscht eine Regel. Ist es eine abgeschaltete Gegenpartei, ist sie danach wieder aktiv. */
export function deleteSuggestionRule(db: Db, id: number): void {
  const info = db.prepare('DELETE FROM suggestion_rules WHERE id = ?').run(id);
  if (info.changes === 0) throw new NotFoundError('The rule was not found.');
}

/** Schaltet eine Gegenpartei ab. Ein zweites Mal gibt denselben Eintrag zurück. */
export function disableParty(db: Db, key: string): { id: number; key: string } {
  const normalized = normalizeParty(key.trim());
  if (normalized === '' || isGeneric(normalized)) throw new InvalidRuleError('The counterparty is not meaningful enough.');
  const existing = db.prepare("SELECT id, pattern FROM suggestion_rules WHERE kind = 'off' AND normalized = ?")
    .get(normalized) as { id: number; pattern: string } | undefined;
  if (existing) return { id: existing.id, key: existing.pattern };
  const id = Number(db.prepare(
    "INSERT INTO suggestion_rules (kind, pattern, normalized, text, category_id) VALUES ('off', ?, ?, NULL, NULL)",
  ).run(normalized, normalized).lastInsertRowid);
  return { id, key: normalized };
}

/** Die abgeschalteten Gegenparteien als Schlüssel. */
export function disabledParties(db: Db): Set<string> {
  return new Set(
    (db.prepare("SELECT normalized FROM suggestion_rules WHERE kind = 'off'").all() as { normalized: string }[])
      .map((r) => r.normalized),
  );
}
