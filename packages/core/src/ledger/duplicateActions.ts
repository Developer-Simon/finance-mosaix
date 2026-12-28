import type { Db } from '../db/database';
import { getBankAccount, isInterestBearing } from '../balances/bankAccounts';
import { CannotMergeError } from '../errors';
import { inputFromTransaction } from '../import/commit';
import { joinNotes } from './combine';
import { excelSource, positionOf, sourcesOf, type SourceRow } from './combineActions';
import {
  choiceAllowed, duplicateBlock, duplicateFixed, duplicatePreset, duplicateSurvivor, isSplit,
  type DuplicateBlock, type DuplicateChoice, type DuplicateFacts, type DuplicateFixed,
} from './duplicates';
import type { LedgerHistory } from './history';
import { getTransaction } from './transactions';
import type { BatchResult, InterestMark, LedgerOp, Transaction, TransactionInput } from './types';

const CANDIDATE_DAYS = 45;
const CANDIDATE_LIMIT = 8;

export interface DuplicatePreview {
  block: DuplicateBlock | null;
  /** Betrag und Kategorie werden nur zusammen gewählt, weil eine Buchung aufgeteilt ist. */
  grouped: boolean;
  fixed: DuplicateFixed | null;
  preset: DuplicateChoice;
  /** Immer zwei, in der Reihenfolge der Ids. */
  sides: { transaction: Transaction; statement: boolean }[];
}

interface Loaded extends DuplicateFacts { sources: SourceRow[] }

function load(db: Db, id: number): Loaded {
  const tx = getTransaction(db, id);
  const sources = sourcesOf(db, id);
  const { c } = db.prepare('SELECT is_correction AS c FROM transactions WHERE id = ?').get(id) as { c: number };
  const { n } = db.prepare(
    `SELECT COUNT(*) AS n FROM transaction_lines d JOIN transaction_lines l ON d.linked_line_id = l.id
      WHERE l.transaction_id = ?`,
  ).get(id) as { n: number };
  const partners = db.prepare(
    `SELECT DISTINCT o.transaction_id AS id FROM statement_sources s
       JOIN statement_sources o ON o.id = s.transfer_source_id OR o.transfer_source_id = s.id
      WHERE s.transaction_id = ? AND o.transaction_id IS NOT NULL`,
  ).all(id) as { id: number }[];
  return {
    tx, sources, statement: sources.length > 0, correction: c === 1,
    linked: n > 0 || tx.lines.some((l) => l.linkedLineId !== null),
    deposits: db.prepare('SELECT deposit_id AS depositId, amount_cents AS cents FROM deposit_links WHERE transaction_id = ?')
      .all(id) as { depositId: number; cents: number | null }[],
    partners: partners.map((p) => p.id),
  };
}

function loadPair(db: Db, ids: readonly number[]): [Loaded, Loaded] {
  const [a, b] = ids;
  if (ids.length !== 2 || a === undefined || b === undefined || a === b) throw new CannotMergeError();
  return [load(db, a), load(db, b)];
}

/** Vergleicht zwei Buchungen, die denselben Vorgang meinen. Schreibt nichts. */
export function duplicateCheck(db: Db, ids: readonly number[]): DuplicatePreview {
  const pair = loadPair(db, ids);
  return {
    block: duplicateBlock(pair), grouped: pair.some((f) => isSplit(f.tx)), fixed: duplicateFixed(pair),
    preset: duplicatePreset(pair), sides: pair.map((f) => ({ transaction: f.tx, statement: f.statement })),
  };
}

/** Buchungen mit gleichem Betrag in zeitlicher Nähe, über alle Konten, die nächsten zuerst. */
export function duplicateCandidates(db: Db, id: number): Transaction[] {
  const tx = getTransaction(db, id);
  const cents = tx.lines.reduce((sum, l) => sum + l.amountCents, 0);
  const rows = db.prepare(
    `SELECT t.id AS id FROM transactions t
      WHERE t.id <> ? AND ABS(julianday(t.date) - julianday(?)) <= ?
        AND (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) = ?
      ORDER BY ABS(julianday(t.date) - julianday(?)), t.id LIMIT ?`,
  ).all(id, tx.date, CANDIDATE_DAYS, cents, tx.date, CANDIDATE_LIMIT) as { id: number }[];
  return rows.map((row) => getTransaction(db, row.id));
}

/** Zinszuordnung der entfallenden Buchung, soweit die bleibende sie tragen kann. */
function movedMark(db: Db, keep: Loaded, drop: Loaded, input: TransactionInput): InterestMark {
  const markOf = db.prepare('SELECT bank_account_id AS bank FROM interest_marks WHERE transaction_id = ?');
  const mark = markOf.get(drop.tx.id) as { bank: number | null } | undefined;
  if (mark === undefined || markOf.get(keep.tx.id) !== undefined) return null;
  if (mark.bank === null) return 'none';
  const kindOf = db.prepare('SELECT kind FROM categories WHERE id = ?');
  const interest = input.lines.some((l) => {
    const row = l.categoryId === null ? undefined : kindOf.get(l.categoryId) as { kind: string } | undefined;
    return row?.kind === 'income' || row?.kind === 'saving';
  });
  return interest && keep.deposits.length === 0 && isInterestBearing(getBankAccount(db, mark.bank)) ? mark.bank : null;
}

/** Führt zwei Buchungen für denselben Vorgang zu einer zusammen. Der Betrag zählt danach einmal. */
export function mergeDuplicate(db: Db, history: LedgerHistory, ids: readonly number[], choice: DuplicateChoice): BatchResult {
  const pair = loadPair(db, ids);
  if (duplicateBlock(pair) !== null || !choiceAllowed(pair, choice)) throw new CannotMergeError();
  const keepSide = duplicateSurvivor(pair);
  const keep = pair[keepSide];
  const drop = pair[keepSide === 0 ? 1 : 0];
  const amount = pair[choice.amount];
  const grouped = pair.some((f) => isSplit(f.tx));
  const base = inputFromTransaction(amount.tx);
  const input: TransactionInput = {
    ...base,
    date: pair[choice.date].tx.date,
    dateIsEstimated: pair[choice.date].tx.dateIsEstimated,
    accountId: pair[choice.account].tx.accountId,
    text: pair[choice.text].tx.text,
    note: joinNotes([...new Set([keep.tx.note, drop.tx.note])]),
    // Ids der Teilzeilen gelten nur für die eigene Buchung.
    lines: base.lines.map(({ id, ...line }) => ({
      ...line,
      ...(amount === keep ? { id } : {}),
      ...(grouped ? {} : { categoryId: pair[choice.category].tx.lines[0]!.categoryId }),
    })),
  };
  const donor = excelSource(db, keep.tx.id) === null ? excelSource(db, drop.tx.id) : null;
  const mark = movedMark(db, keep, drop, input);
  // Umsätze behalten ihre Teilzeile nur, wenn die Teilzeilen ihrer Buchung bleiben.
  const rebook = pair.flatMap((f) => f.sources.map((s) => ({
    sourceId: s.id, booking: { id: keep.tx.id }, skipped: false,
    line: f === amount && s.line_id !== null ? positionOf(f.tx, s) : null,
  })));
  const ops: LedgerOp[] = [
    { type: 'update', id: keep.tx.id, input, ...(donor ? { source: donor } : {}) },
    { type: 'delete', id: drop.tx.id },
  ];
  if (mark !== null) ops.push({ type: 'markInterest', id: keep.tx.id, mark });
  if (rebook.length > 0) ops.push({ type: 'importStatements', statements: [], rebook, pairs: [] });
  // Vorgänge des Depots zeigen danach auf die bleibende Buchung. Eine Buchung darf mehrere Vorgänge haben.
  const trades = db.prepare('SELECT id FROM trades WHERE transaction_id = ? ORDER BY id').all(drop.tx.id) as { id: number }[];
  ops.push(...trades.map((t): LedgerOp => ({ type: 'linkTrade', tradeId: t.id, transactionId: keep.tx.id })));
  return history.apply(ops);
}
