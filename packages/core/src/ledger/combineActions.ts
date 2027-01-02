import type { Db } from '../db/database';
import { CannotCombineError } from '../errors';
import { combineBlock, combineParts, mainPart, type CombineBlock, type CombinePart } from './combine';
import type { LedgerHistory } from './history';
import type { DepositRole } from '../deposits/types';
import { rememberedCategoryId, TRANSFER_CATEGORY } from './metaCategory';
import { getTransaction } from './transactions';
import type { BatchResult, BookingRef, ImportSourceInput, LedgerOp, Transaction, TransactionInput } from './types';

export type SeparateState = 'hidden' | 'blocked' | 'ready';

const MAX_TEXT = 200;
const MAX_NOTE = 2000;

export interface SourceRow {
  id: number; booking_date: string; amount_cents: number; counterparty: string | null; operation: string;
  raw_text: string; transfer_source_id: number | null; line_id: number | null;
}
/** Verknüpfung einer Buchung; cents ist der Anteil, bei ganzer Verknüpfung der Buchungsbetrag. */
interface LinkOf { depositId: number; role: DepositRole; cents: number; whole: boolean }
interface Loaded { tx: Transaction; sources: SourceRow[]; part: CombinePart; links: LinkOf[] }

export const sourcesOf = (db: Db, txId: number) => db.prepare(
  `SELECT id, booking_date, amount_cents, counterparty, operation, raw_text, transfer_source_id, line_id
     FROM statement_sources WHERE transaction_id = ? ORDER BY booking_date, id`,
).all(txId) as SourceRow[];

/** Position der Teilzeile, in die ein Umsatz eingegangen ist; null, wenn sie nicht eindeutig ist. */
export function positionOf(tx: Transaction, source: Pick<SourceRow, 'line_id'>): number | null {
  const index = tx.lines.findIndex((l) => l.id === source.line_id);
  if (index >= 0) return index;
  return tx.lines.length === 1 ? 0 : null;
}

function load(db: Db, id: number): Loaded {
  const tx = getTransaction(db, id);
  const sources = sourcesOf(db, id);
  const transferId = rememberedCategoryId(db, TRANSFER_CATEGORY.key);
  const { c } = db.prepare('SELECT is_correction AS c FROM transactions WHERE id = ?').get(id) as { c: number };
  const { n } = db.prepare(
    `SELECT COUNT(*) AS n FROM transaction_lines d JOIN transaction_lines l ON d.linked_line_id = l.id
      WHERE l.transaction_id = ?`,
  ).get(id) as { n: number };
  const bookingTotal = tx.lines.reduce((sum, l) => sum + l.amountCents, 0);
  const links: LinkOf[] = (db.prepare(
    'SELECT deposit_id AS depositId, role, amount_cents AS amountCents FROM deposit_links WHERE transaction_id = ?',
  ).all(id) as { depositId: number; role: DepositRole; amountCents: number | null }[])
    .map((k) => ({ depositId: k.depositId, role: k.role, cents: k.amountCents ?? bookingTotal, whole: k.amountCents === null }));
  return {
    tx, sources, links,
    part: {
      date: tx.date, dateIsEstimated: tx.dateIsEstimated, accountId: tx.accountId, text: tx.text, note: tx.note,
      lines: tx.lines.map(({ categoryId, amountCents, expression }) => ({ categoryId, amountCents, expression })),
      transfer: sources.some((s) => s.transfer_source_id !== null)
        || (transferId !== null && tx.lines.some((l) => l.categoryId === transferId)),
      correction: c === 1,
      linked: n > 0 || tx.lines.some((l) => l.linkedLineId !== null),
      deposits: links.map(({ depositId, cents }) => ({ depositId, cents })),
    },
  };
}

export function excelSource(db: Db, txId: number): ImportSourceInput | null {
  const row = db.prepare(
    `SELECT file_name AS fileName, sheet_name AS sheetName, month, excel_nr AS excelNr, last_imported AS lastImported, split
       FROM import_sources WHERE transaction_id = ?`,
  ).get(txId) as (Omit<ImportSourceInput, 'split'> & { split: number }) | undefined;
  return row ? { ...row, split: row.split === 1 } : null;
}

const total = (l: Loaded) => l.tx.lines.reduce((sum, line) => sum + line.amountCents, 0);

/** Kategorie eines Umsatzes nach der Teilzeile, in die er eingegangen ist. */
function categoryOf(tx: Transaction, source: Pick<SourceRow, 'line_id'>): number | null {
  const position = positionOf(tx, source);
  return position === null ? null : tx.lines[position]!.categoryId;
}

/**
 * Trennen ist nur bei mindestens zwei Umsätzen möglich; sonst wird der Befehl ausgeblendet. Gesperrt ist es bei
 * Excel-Nummer oder Verknüpfung, bei einem Umsatz ohne eindeutige Teilzeile, wenn eine Teilzeile nicht
 * genau der Summe ihrer Umsätze entspricht (eine Teilzeile ohne Umsatz hat die Summe 0) und bei einem Umsatz
 * aus einem anderen Monat.
 */
function separateStateOf(db: Db, l: Loaded): SeparateState {
  if (l.sources.length < 2) return 'hidden';
  if (excelSource(db, l.tx.id) !== null || l.part.linked) return 'blocked';
  // Trennen setzt das Datum des Umsatzes; in einem anderen Monat würden sich die Monatssummen ändern.
  if (l.sources.some((s) => s.booking_date.slice(0, 7) !== l.tx.date.slice(0, 7))) return 'blocked';
  const sums = new Map<number, number>();
  for (const s of l.sources) {
    const position = positionOf(l.tx, s);
    if (position === null) return 'blocked';
    sums.set(position, (sums.get(position) ?? 0) + s.amount_cents);
  }
  const matches = l.tx.lines.every((line, i) => line.amountCents === (sums.get(i) ?? 0));
  return matches ? 'ready' : 'blocked';
}

/** Prüft, ob die Buchungen zusammengerechnet und getrennt werden können. Schreibt nichts. */
export function combineCheck(db: Db, ids: readonly number[]): { combine: CombineBlock | null; separate: SeparateState } {
  const loaded = [...new Set(ids)].map((id) => load(db, id));
  const combine = combineBlock(loaded.map((l) => l.part));
  const separate = loaded.length === 1 ? separateStateOf(db, loaded[0]!) : 'hidden';
  return { combine, separate };
}

export function combineTransactions(db: Db, history: LedgerHistory, ids: readonly number[]): BatchResult {
  const loaded = [...new Set(ids)].map((id) => load(db, id));
  const parts = loaded.map((l) => l.part);
  if (combineBlock(parts) !== null) throw new CannotCombineError();
  const keep = loaded[mainPart(parts)]!;
  const { input, lineOf } = combineParts(parts);
  // Ohne eigene Excel-Nummer übernimmt die bleibende Buchung die des größten Teils mit Nummer.
  const donor = excelSource(db, keep.tx.id) !== null ? null : [...loaded]
    .sort((a, b) => Math.abs(total(b)) - Math.abs(total(a)))
    .map((l) => excelSource(db, l.tx.id))
    .find((s) => s !== null) ?? null;
  const rebook = loaded.flatMap((l, i) => l.sources.map((s) => {
    const position = positionOf(l.tx, s);
    return { sourceId: s.id, booking: { id: keep.tx.id }, skipped: false, line: position === null ? null : lineOf[i]![position]! };
  }));
  // Die bleibende Buchung übernimmt je Festgeld die Summe der Anteile; die Rolle ist „repayment“, wenn ein Teil sie hat, sonst die des größten Teils.
  // Gehört alles zu einem Festgeld und ist ganz, bleibt die Verknüpfung ganz (ohne Anteil).
  const links = loaded.flatMap((l) => l.links);
  const singleWhole = links.every((k) => k.whole) && new Set(links.map((k) => k.depositId)).size === 1;
  const shares = [...new Set(links.map((k) => k.depositId))].map((depositId): LedgerOp => {
    const mine = links.filter((k) => k.depositId === depositId);
    const largest = [...mine].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))[0]!;
    return {
      type: 'linkDeposit',
      depositId,
      transactionId: keep.tx.id,
      role: mine.some((k) => k.role === 'repayment') ? 'repayment' : largest.role,
      ...(singleWhole ? {} : { cents: mine.reduce((sum, k) => sum + k.cents, 0) }),
    };
  });
  const deposit: LedgerOp[] = shares.length > 0 ? [{ type: 'unlinkDeposit', transactionId: keep.tx.id }, ...shares] : [];
  // Vorgänge des Depots zeigen danach auf die bleibende Buchung. Eine Buchung darf mehrere Vorgänge haben.
  const trades = loaded.filter((l) => l !== keep).flatMap((l) =>
    (db.prepare('SELECT id FROM trades WHERE transaction_id = ? ORDER BY id').all(l.tx.id) as { id: number }[])
      .map((t): LedgerOp => ({ type: 'linkTrade', tradeId: t.id, transactionId: keep.tx.id })));
  return history.apply([
    { type: 'update', id: keep.tx.id, input, ...(donor ? { source: donor } : {}) },
    ...loaded.filter((l) => l !== keep).map((l): LedgerOp => ({ type: 'delete', id: l.tx.id })),
    ...(rebook.length > 0 ? [{ type: 'importStatements', statements: [], rebook, pairs: [] } as LedgerOp] : []),
    ...deposit,
    ...trades,
  ]);
}

/** Kategorie eines Umsatzes nach der Regel des Trennens. */
export function sourceCategory(db: Db, sourceId: number): number | null {
  const row = db.prepare('SELECT transaction_id, line_id FROM statement_sources WHERE id = ?')
    .get(sourceId) as { transaction_id: number | null; line_id: number | null } | undefined;
  if (!row || row.transaction_id === null) return null;
  const tx = getTransaction(db, row.transaction_id);
  return categoryOf(tx, row);
}

export function separateTransaction(db: Db, history: LedgerHistory, id: number): BatchResult {
  const l = load(db, id);
  if (separateStateOf(db, l) !== 'ready') throw new CannotCombineError();
  // Der größte Umsatz behält die Buchung, bei Gleichstand der erste.
  let main = 0;
  l.sources.forEach((s, i) => {
    if (Math.abs(s.amount_cents) > Math.abs(l.sources[main]!.amount_cents)) main = i;
  });
  const inputOf = (s: SourceRow): TransactionInput => ({
    date: s.booking_date, accountId: l.tx.accountId,
    text: (s.counterparty || s.operation).slice(0, MAX_TEXT), note: s.raw_text.slice(0, MAX_NOTE),
    lines: [{ categoryId: categoryOf(l.tx, s), amountCents: s.amount_cents }],
  });
  const ops: LedgerOp[] = [];
  const rebook: { sourceId: number; booking: BookingRef; skipped: boolean }[] = [];
  let creates = 0;
  l.sources.forEach((s, i) => {
    if (i === main) {
      ops.push({ type: 'update', id, input: inputOf(s) });
      rebook.push({ sourceId: s.id, booking: { id }, skipped: false });
    } else {
      ops.push({ type: 'create', input: inputOf(s) });
      rebook.push({ sourceId: s.id, booking: { create: creates++ }, skipped: false });
    }
  });
  return history.apply([...ops, { type: 'importStatements', statements: [], rebook, pairs: [] }]);
}
