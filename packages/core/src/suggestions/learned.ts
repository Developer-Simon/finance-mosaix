import type { Db } from '../db/database';
import { rememberedCategoryId, TRANSFER_CATEGORY } from '../ledger/metaCategory';
import { isGeneric, partyKey } from './keywords';
import { normalizeParty } from './normalize';
import type { LearnedBooking, LearnedIndex } from './types';

export type { LearnedBooking, LearnedIndex } from './types';

// Eine Buchung mit ihrer Herkunft aus Auszug und Excel, wie sie für den Index gelesen wird.
interface LearnRow {
  text: string;
  is_correction: number;
  transfer_source_id: number | null;
  counterparty: string | null;
  operation: string | null;
  line_count: number;
  category_id: number | null;
  source_count: number;
  source_category_id: number | null;
  statement_id: number | null;
  line_id: number | null;
  excel_id: number | null;
  date: string;
}

const add = (map: Map<string, LearnedBooking[]>, key: string, booking: LearnedBooking): void => {
  const list = map.get(key);
  if (list) list.push(booking);
  else map.set(key, [booking]);
};

/**
 * Lernt aus allen Buchungen: Auszugsbuchungen mit einer Kategorie nach Gegenpartei, alle übrigen nach Text.
 * Paare, Korrekturen und Umbuchungen zwischen eigenen Konten lernen nichts. Jüngste Buchung zuerst.
 */
export function buildLearnedIndex(db: Db): LearnedIndex {
  const transferId = rememberedCategoryId(db, TRANSFER_CATEGORY.key);
  const rows = db.prepare(
    `SELECT t.text, t.date, t.is_correction, s.id AS statement_id, s.transfer_source_id, s.counterparty, s.operation,
            (SELECT COUNT(*) FROM transaction_lines l WHERE l.transaction_id = t.id) AS line_count,
            (SELECT l.category_id FROM transaction_lines l WHERE l.transaction_id = t.id ORDER BY l.position, l.id LIMIT 1) AS category_id,
            (SELECT COUNT(*) FROM statement_sources o WHERE o.transaction_id = t.id) AS source_count,
            (SELECT l.category_id FROM transaction_lines l WHERE l.id = s.line_id) AS source_category_id,
            s.line_id AS line_id,
            i.transaction_id AS excel_id
       FROM transactions t
       LEFT JOIN statement_sources s ON s.transaction_id = t.id
       LEFT JOIN import_sources i ON i.transaction_id = t.id
      ORDER BY t.date DESC, t.id DESC`,
  ).all() as LearnRow[];

  const parties = new Map<string, LearnedBooking[]>();
  const texts = new Map<string, LearnedBooking[]>();
  for (const row of rows) {
    if (row.is_correction === 1 || row.transfer_source_id !== null) continue;
    // Nur eine einzige Teilzeile zählt als Kategorie. Bei mehreren Teilzeilen zählt je Umsatz seine Teilzeile.
    // Zusammengerechnete Buchungen lernen keinen Text.
    const combined = row.source_count > 1 || row.line_id !== null;
    const categoryId = row.line_count === 1 ? row.category_id : (combined ? row.source_category_id : null);
    if (categoryId !== null && categoryId === transferId) continue;

    const booking: LearnedBooking = { text: combined ? '' : row.text, categoryId, fromExcel: row.excel_id !== null, date: row.date };
    // Auszugsbuchungen lernen nach Gegenpartei, auch ohne Kategorie oder geteilt; ohne Schlüssel gar nichts.
    if (row.statement_id !== null) {
      const key = partyKey({ counterparty: row.counterparty, operation: row.operation ?? '' });
      if (key !== '') add(parties, key, booking);
      continue;
    }
    const key = normalizeParty(row.text);
    if (key.length >= 3 && !isGeneric(key)) add(texts, key, booking);
  }
  return { parties, texts };
}

/**
 * Mehrheit über die letzten zehn Zuweisungen (Buchungen mit Kategorie). Gebraucht werden mindestens zwei Drittel.
 * Ohne Zuweisung gibt es keine Kategorie und keinen Konflikt.
 */
export function majorityCategory(bookings: readonly LearnedBooking[]): { categoryId: number | null; mixed: boolean } {
  const assigned = bookings.filter((b) => b.categoryId !== null).slice(0, 10);
  if (assigned.length === 0) return { categoryId: null, mixed: false };
  const counts = new Map<number, number>();
  for (const b of assigned) counts.set(b.categoryId!, (counts.get(b.categoryId!) ?? 0) + 1);
  let top: number | null = null;
  let topCount = 0;
  for (const [id, n] of counts) {
    if (n > topCount) { top = id; topCount = n; }
  }
  if (topCount * 3 >= assigned.length * 2) return { categoryId: top, mixed: false };
  return { categoryId: null, mixed: true };
}

/** Jüngster nicht leerer Text; null, wenn alle leer sind. */
export function latestText(bookings: readonly LearnedBooking[]): string | null {
  const found = bookings.find((b) => b.text.trim() !== '');
  return found ? found.text : null;
}
