import { createHash } from 'node:crypto';
import type { Db } from '../db/database';
import { insertRow } from '../balances/store';
import { InvalidTransactionError } from '../errors';
import type { BookingRef, LedgerOp, SourceRef } from '../ledger/types';
import type { StatementLine } from './types';

type Row = Record<string, unknown>;
export type ImportStatementsOp = Extract<LedgerOp, { type: 'importStatements' }>;

// Fingerprint einer Auszugsbuchung: Datum, Betrag in Cent und Rohtext (Großschreibung, einfache Leerzeichen).
export function fingerprintOf(line: Pick<StatementLine, 'bookingDate' | 'cents' | 'rawText'>): string {
  const text = line.rawText.trim().replace(/\s+/g, ' ').toUpperCase();
  return createHash('sha256').update(`${line.bookingDate}|${line.cents}|${text}`).digest('hex');
}

/** Auszüge und Buchungen, die ein Batch berührt. Vor dem Schreiben ermittelt. */
export interface StatementScope { statementIds: number[]; bookingIds: number[] }
/** Auszug mit allen Zeilen; Zeilen tragen transaction_id, die Verknüpfung stellt history.ts wieder her. */
export interface StatementSnap { row: Row; sources: Row[] }
/** Null, wenn der Auszug zum Zeitpunkt nicht existiert. */
export type StatementSnapshot = Map<number, StatementSnap | null>;

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
const unique = (ids: readonly number[]) => [...new Set(ids)];

const bookingOf = (ref: BookingRef): number | null => (ref !== null && 'id' in ref ? ref.id : null);

/** Nachbarn über Paare: Auszüge, deren Zeilen per transfer_source_id zusammenhängen. */
function transferClosure(db: Db, ids: readonly number[]): number[] {
  const all = new Set(ids);
  let frontier = [...all];
  while (frontier.length > 0) {
    const ph = placeholders(frontier.length);
    const rows = db.prepare(
      `SELECT DISTINCT other.statement_id AS id FROM statement_sources s
         JOIN statement_sources other ON other.id = s.transfer_source_id OR other.transfer_source_id = s.id
        WHERE s.statement_id IN (${ph})`,
    ).all(...frontier) as { id: number }[];
    frontier = rows.map((r) => r.id).filter((id) => !all.has(id));
    for (const id of frontier) all.add(id);
  }
  return [...all];
}

/** Ermittelt vor dem Schreiben, welche Auszüge und Buchungen ein Batch berührt. */
export function statementScope(db: Db, ops: readonly LedgerOp[]): StatementScope {
  const statements = new Set<number>();
  const bookings = new Set<number>();
  const sourceRow = (id: number) => db.prepare('SELECT statement_id, transaction_id FROM statement_sources WHERE id = ?')
    .get(id) as { statement_id: number; transaction_id: number | null } | undefined;
  for (const op of ops) {
    if (op.type !== 'importStatements') continue;
    for (const st of op.statements) {
      const existing = db.prepare('SELECT id FROM statements WHERE bank_account_id = ? AND period_from = ? AND period_to = ?')
        .get(st.bankAccountId, st.from, st.to) as { id: number } | undefined;
      if (existing) statements.add(existing.id);
      for (const line of st.lines) {
        const id = bookingOf(line.booking);
        if (id !== null) bookings.add(id);
      }
    }
    const refs: SourceRef[] = [...op.rebook.map((r) => ({ sourceId: r.sourceId })), ...op.pairs.flat()];
    for (const r of op.rebook) {
      const id = bookingOf(r.booking);
      if (id !== null) bookings.add(id);
    }
    for (const ref of refs) {
      if (!('sourceId' in ref)) continue;
      const row = sourceRow(ref.sourceId);
      if (!row) throw new InvalidTransactionError('Die Auszugszeile wurde nicht gefunden.');
      statements.add(row.statement_id);
      if (row.transaction_id !== null) bookings.add(row.transaction_id);
    }
  }
  // Berührte Auszüge und ihre Paarpartner: Zeilen werden beim Wiederherstellen neu eingefügt.
  const statementIds = transferClosure(db, [...statements]);
  for (const id of statementIds) {
    const rows = db.prepare('SELECT transaction_id FROM statement_sources WHERE statement_id = ? AND transaction_id IS NOT NULL')
      .all(id) as { transaction_id: number }[];
    for (const r of rows) bookings.add(r.transaction_id);
  }
  return { statementIds, bookingIds: [...bookings] };
}

export function snapshotStatements(db: Db, ids: readonly number[]): StatementSnapshot {
  const result: StatementSnapshot = new Map();
  for (const id of unique(ids)) {
    const row = db.prepare('SELECT * FROM statements WHERE id = ?').get(id) as Row | undefined;
    if (!row) {
      result.set(id, null);
      continue;
    }
    const sources = db.prepare('SELECT * FROM statement_sources WHERE statement_id = ? ORDER BY id').all(id) as Row[];
    result.set(id, { row, sources });
  }
  return result;
}

/** Löscht die Auszüge des Snapshots samt Zeilen (Zeilen zuerst, damit keine Kaskade Paare kappt). */
export function clearStatements(db: Db, snap: StatementSnapshot): void {
  const ids = [...snap.keys()];
  if (ids.length === 0) return;
  const ph = placeholders(ids.length);
  db.prepare(`UPDATE statement_sources SET transfer_source_id = NULL WHERE statement_id IN (${ph})`).run(...ids);
  db.prepare(`DELETE FROM statement_sources WHERE statement_id IN (${ph})`).run(...ids);
  db.prepare(`DELETE FROM statements WHERE id IN (${ph})`).run(...ids);
}

/** Fügt die Auszüge und Zeilen ein, ohne Buchungs- und Paarverweise (die setzt restore danach). */
export function insertStatements(db: Db, snap: StatementSnapshot): void {
  const live = [...snap.values()].filter((s): s is StatementSnap => s !== null);
  for (const s of live) insertRow(db, 'statements', s.row);
  for (const s of live) {
    for (const src of s.sources) insertRow(db, 'statement_sources', { ...src, transaction_id: null, transfer_source_id: null, line_id: null });
  }
}

export function restoreTransfers(db: Db, snap: StatementSnapshot): void {
  for (const s of snap.values()) {
    if (!s) continue;
    for (const src of s.sources) {
      if (src.transfer_source_id != null) {
        db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(src.transfer_source_id, src.id);
      }
    }
  }
}

/** Buchung eines Verweises im Batch: create zeigt auf die im Batch angelegte Buchung. */
function bookingId(created: readonly number[], ref: BookingRef): number | null {
  if (ref === null) return null;
  if ('id' in ref) return ref.id;
  const id = created[ref.create];
  if (id === undefined) throw new InvalidTransactionError('Die Buchung fehlt im Batch.');
  return id;
}

/** Eine Teilzeile ist „einfach“: einzige Teilzeile, kein Gesamtbetrag, keine Excel-Herkunft, nicht verknüpft. */
function isPlain(db: Db, txId: number): boolean {
  const tx = db.prepare('SELECT total_cents FROM transactions WHERE id = ?').get(txId) as { total_cents: number | null };
  if (tx.total_cents !== null) return false;
  if (db.prepare('SELECT 1 FROM import_sources WHERE transaction_id = ?').get(txId)) return false;
  const lines = db.prepare(
    `SELECT l.linked_line_id, (SELECT COUNT(*) FROM transaction_lines d WHERE d.linked_line_id = l.id) AS deps
       FROM transaction_lines l WHERE l.transaction_id = ?`,
  ).all(txId) as { linked_line_id: number | null; deps: number }[];
  return lines.length === 1 && lines[0]!.linked_line_id === null && lines[0]!.deps === 0;
}

/** Teilzeile einer Buchung an Position; fehlende Position ergibt null, eine nicht vorhandene Teilzeile wirft. */
function lineOf(db: Db, txId: number | null, position: number | null | undefined): number | null {
  if (position == null) return null;
  const row = txId === null ? undefined : db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ? AND position = ?')
    .get(txId, position) as { id: number } | undefined;
  if (!row) throw new InvalidTransactionError('Die Teilzeile wurde nicht gefunden.');
  return row.id;
}

/** Schreibt einen Auszugs-Batch. Liefert die berührten Auszug-IDs. created = IDs der create-Operationen des Batches. */
export function applyStatementImport(db: Db, op: ImportStatementsOp, created: readonly number[]): number[] {
  const touched: number[] = [];
  const lineSourceIds: number[][] = [];
  for (const st of op.statements) {
    const existing = db.prepare('SELECT id FROM statements WHERE bank_account_id = ? AND period_from = ? AND period_to = ?')
      .get(st.bankAccountId, st.from, st.to) as { id: number } | undefined;
    let statementId: number;
    if (existing) {
      statementId = existing.id;
    } else {
      const info = db.prepare(
        `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, file_id, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(st.bankAccountId, st.from, st.to, st.openingCents, st.closingCents, st.fileId, new Date().toISOString());
      statementId = Number(info.lastInsertRowid);
    }
    touched.push(statementId);
    let position = (db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM statement_sources WHERE statement_id = ?')
      .get(statementId) as { p: number }).p;
    const ids: number[] = [];
    for (const line of st.lines) {
      // Bereits vorhandene Zeilen bleiben unverändert; nur neue werden angehängt.
      const known = db.prepare('SELECT id FROM statement_sources WHERE bank_account_id = ? AND fingerprint = ? AND occurrence = ?')
        .get(st.bankAccountId, line.fingerprint, line.occurrence) as { id: number } | undefined;
      if (known) {
        ids.push(known.id);
        continue;
      }
      position += 1;
      const txId = bookingId(created, line.booking);
      const info = db.prepare(
        `INSERT INTO statement_sources (statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
           counterparty, counterparty_iban, operation, purpose, raw_text, fingerprint, occurrence, transaction_id, skipped, line_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(statementId, st.bankAccountId, position, line.bookingDate, line.valueDate, line.cents, line.counterparty,
        line.counterpartyIban, line.operation, line.purpose, line.rawText, line.fingerprint, line.occurrence,
        txId, line.skipped ? 1 : 0, lineOf(db, txId, line.line));
      ids.push(Number(info.lastInsertRowid));
    }
    lineSourceIds.push(ids);
  }
  for (const r of op.rebook) {
    const row = db.prepare('SELECT statement_id FROM statement_sources WHERE id = ?').get(r.sourceId) as { statement_id: number } | undefined;
    if (!row) throw new InvalidTransactionError('Die Auszugszeile wurde nicht gefunden.');
    const txId = bookingId(created, r.booking);
    db.prepare('UPDATE statement_sources SET transaction_id = ?, skipped = ?, line_id = ? WHERE id = ?')
      .run(txId, r.skipped ? 1 : 0, lineOf(db, txId, r.line), r.sourceId);
    touched.push(row.statement_id);
  }
  const resolve = (ref: SourceRef): number => {
    if ('sourceId' in ref) return ref.sourceId;
    const id = lineSourceIds[ref.statement]?.[ref.line];
    if (id === undefined) throw new InvalidTransactionError('Die Auszugszeile wurde nicht gefunden.');
    return id;
  };
  const txOf = (sourceId: number) => (db.prepare('SELECT transaction_id FROM statement_sources WHERE id = ?')
    .get(sourceId) as { transaction_id: number | null }).transaction_id;
  for (const [a, b] of op.pairs) {
    const sa = resolve(a);
    const sb = resolve(b);
    db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(sb, sa);
    db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(sa, sb);
    // Nur einfache Buchungen werden verknüpft; Betrag und Teilzeilen bleiben unverändert.
    const ta = txOf(sa);
    const tb = txOf(sb);
    if (ta !== null && tb !== null && ta !== tb && isPlain(db, ta) && isPlain(db, tb)) {
      const lineB = db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ?').get(tb) as { id: number };
      db.prepare('UPDATE transaction_lines SET linked_line_id = ? WHERE transaction_id = ?').run(lineB.id, ta);
    }
  }
  return unique(touched);
}
