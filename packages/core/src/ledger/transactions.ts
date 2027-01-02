import type { Db } from '../db/database';
import {
  InvalidAmountError, InvalidCategoryError, InvalidLinkError, InvalidTransactionError, NotFoundError,
} from '../errors';
import { AmountParseError, MAX_ABS_CENTS, parseAmountInput } from '../money';
import type { ImportSourceInput, LinkRef, LineInput, Line, Transaction, TransactionInput } from './types';

interface TxRow {
  id: number; date: string; date_is_estimated: number; account_id: number; text: string; note: string;
  total_cents: number | null; excel_nr: number | null;
}
interface LineRow {
  id: number; transaction_id: number; position: number; category_id: number | null; amount_cents: number;
  expression: string | null; linked_line_id: number | null;
}
interface ResolvedLine {
  id: number | undefined; categoryId: number | null; amountCents: number; expression: string | null; linkedLineId: number | null;
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

function loadTransactions(db: Db, ids: readonly number[]): Transaction[] {
  if (ids.length === 0) return [];
  const headers = db.prepare(
    `SELECT t.id, t.date, t.date_is_estimated, t.account_id, t.text, t.note, t.total_cents, s.excel_nr
       FROM transactions t LEFT JOIN import_sources s ON s.transaction_id = t.id
      WHERE t.id IN (${placeholders(ids.length)})`,
  ).all(...ids) as TxRow[];
  const lineRows = db.prepare(
    `SELECT id, transaction_id, position, category_id, amount_cents, expression, linked_line_id
       FROM transaction_lines WHERE transaction_id IN (${placeholders(ids.length)})
      ORDER BY transaction_id, position, id`,
  ).all(...ids) as LineRow[];
  const linesByTx = new Map<number, Line[]>();
  for (const row of lineRows) {
    const list = linesByTx.get(row.transaction_id) ?? [];
    list.push({
      id: row.id, position: row.position, categoryId: row.category_id, amountCents: row.amount_cents,
      expression: row.expression, linkedLineId: row.linked_line_id,
    });
    linesByTx.set(row.transaction_id, list);
  }
  const byId = new Map(headers.map((h) => [h.id, h]));
  return ids.flatMap((id) => {
    const h = byId.get(id);
    if (!h) return [];
    return [{
      id: h.id, date: h.date, dateIsEstimated: h.date_is_estimated === 1, accountId: h.account_id,
      text: h.text, note: h.note, totalCents: h.total_cents, lines: linesByTx.get(id) ?? [], excelNr: h.excel_nr,
    }];
  });
}

export function listTransactions(db: Db, query: { month?: string; q?: string; limit?: number }): Transaction[] {
  const params: unknown[] = [];
  const where = query.month === undefined ? '' : 'WHERE t.date LIKE ?';
  if (query.month !== undefined) params.push(`${query.month}-%`);
  const direction = query.month === undefined ? 'DESC' : 'ASC';
  const rows = db.prepare(
    `SELECT t.id, t.text, t.note FROM transactions t ${where}
      ORDER BY t.date ${direction}, t.id ${direction}`,
  ).all(...params) as { id: number; text: string; note: string }[];
  const needle = query.q?.trim().toLowerCase() ?? '';
  let ids = rows
    .filter((r) => needle === '' || r.text.toLowerCase().includes(needle) || r.note.toLowerCase().includes(needle))
    .map((r) => r.id);
  const limit = query.limit ?? (query.month === undefined ? 50 : undefined);
  if (limit !== undefined) ids = ids.slice(0, limit);
  return loadTransactions(db, ids);
}

export function getTransaction(db: Db, id: number): Transaction {
  const [tx] = loadTransactions(db, [id]);
  if (!tx) throw new NotFoundError('Die Buchung wurde nicht gefunden.');
  return tx;
}

function isValidDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function validateHeader(db: Db, input: TransactionInput): void {
  if (!isValidDate(input.date)) throw new InvalidTransactionError('Das Datum ist ungültig.');
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(input.accountId)) {
    throw new InvalidTransactionError('Das Konto existiert nicht.');
  }
  if ([...input.text].length > 200) throw new InvalidTransactionError('Der Text darf höchstens 200 Zeichen haben.');
  if ([...(input.note ?? '')].length > 2000) throw new InvalidTransactionError('Die Notiz darf höchstens 2000 Zeichen haben.');
  if (input.lines.length < 1) throw new InvalidTransactionError('Eine Buchung braucht mindestens eine Teilzeile.');
  const total = input.totalCents ?? null;
  if (total !== null && (!Number.isInteger(total) || Math.abs(total) > MAX_ABS_CENTS)) {
    throw new InvalidTransactionError('Der Gesamtbetrag ist ungültig.');
  }
  if (total !== null && input.lines.length < 2) {
    throw new InvalidTransactionError('Eine Aufteilung braucht mindestens zwei Teilzeilen.');
  }
}

function validateCategory(db: Db, categoryId: number | null): void {
  if (categoryId === null) return;
  const row = db.prepare(
    `SELECT (SELECT COUNT(*) FROM categories c WHERE c.parent_id = cat.id) AS children
       FROM categories cat WHERE cat.id = ?`,
  ).get(categoryId) as { children: number } | undefined;
  if (!row) throw new InvalidCategoryError('Die Kategorie existiert nicht.');
  if (row.children > 0) throw new InvalidCategoryError('Bitte eine Unterkategorie wählen.');
}

function resolveAmount(db: Db, line: LineInput, txId: number | null): Pick<ResolvedLine, 'amountCents' | 'expression' | 'linkedLineId'> {
  if (line.linkedLineId != null) {
    const target = db.prepare(
      `SELECT l.transaction_id, l.position, l.amount_cents, l.linked_line_id, t.total_cents
         FROM transaction_lines l JOIN transactions t ON t.id = l.transaction_id WHERE l.id = ?`,
    ).get(line.linkedLineId) as {
      transaction_id: number; position: number; amount_cents: number; linked_line_id: number | null; total_cents: number | null;
    } | undefined;
    if (!target) throw new InvalidLinkError('Die verknüpfte Teilzeile existiert nicht.');
    if (target.transaction_id === txId) throw new InvalidLinkError('Eine Teilzeile kann nicht mit derselben Buchung verknüpft werden.');
    if (target.linked_line_id !== null) throw new InvalidLinkError('Verknüpfungen dürfen nicht verkettet werden.');
    if (target.total_cents !== null && target.position === 0) {
      throw new InvalidLinkError('Auf den Rest einer Aufteilung kann nicht verknüpft werden.');
    }
    return { amountCents: -target.amount_cents, expression: null, linkedLineId: line.linkedLineId };
  }
  if (line.expression != null) {
    try {
      const parsed = parseAmountInput(line.expression);
      return { amountCents: parsed.cents, expression: parsed.expression, linkedLineId: null };
    } catch (err) {
      if (err instanceof AmountParseError) throw new InvalidAmountError(err.message);
      throw err;
    }
  }
  const amount = line.amountCents;
  if (amount == null || !Number.isInteger(amount) || Math.abs(amount) > MAX_ABS_CENTS) {
    throw new InvalidAmountError('Bitte einen gültigen Betrag eingeben.');
  }
  return { amountCents: amount, expression: null, linkedLineId: null };
}

/** Berechnet Beträge und Verknüpfungen aller Teilzeilen und validiert sie. */
function resolveLines(db: Db, input: TransactionInput, txId: number | null): ResolvedLine[] {
  const total = input.totalCents ?? null;
  if (total !== null) {
    const first = input.lines[0]!;
    if (first.expression != null || first.linkedLineId != null) {
      throw new InvalidTransactionError('Die erste Teilzeile ist der Rest und darf keinen Betrag oder keine Verknüpfung haben.');
    }
  }
  const resolved = input.lines.map((line, index): ResolvedLine => {
    const categoryId = line.categoryId ?? null;
    if (line.id !== undefined && line.linkedLineId != null) {
      const { n } = db.prepare('SELECT COUNT(*) AS n FROM transaction_lines WHERE linked_line_id = ?').get(line.id) as { n: number };
      if (n > 0) throw new InvalidLinkError('Eine Teilzeile mit Verknüpfungen auf sich kann selbst keine Verknüpfung bekommen.');
    }
    validateCategory(db, categoryId);
    if (total !== null && index === 0) {
      return { id: line.id, categoryId, amountCents: 0, expression: null, linkedLineId: null };
    }
    return { id: line.id, categoryId, ...resolveAmount(db, line, txId) };
  });
  if (total !== null) {
    const rest = resolved.slice(1).reduce((sum, line) => sum + line.amountCents, 0);
    resolved[0]!.amountCents = total - rest;
  }
  return resolved;
}

function writeLines(db: Db, txId: number, lines: ResolvedLine[]): number[] {
  return lines.map((line, position) => {
    if (line.id !== undefined) {
      db.prepare(
        `UPDATE transaction_lines SET position = ?, category_id = ?, amount_cents = ?, expression = ?, linked_line_id = ?
          WHERE id = ? AND transaction_id = ?`,
      ).run(position, line.categoryId, line.amountCents, line.expression, line.linkedLineId, line.id, txId);
      return line.id;
    }
    return Number(db.prepare(
      `INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents, expression, linked_line_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(txId, position, line.categoryId, line.amountCents, line.expression, line.linkedLineId).lastInsertRowid);
  });
}

/** Rest einer Aufteilung (Position 0) = Gesamtbetrag minus die übrigen Teilzeilen. */
function refreshRest(db: Db, txId: number): void {
  const tx = db.prepare('SELECT total_cents FROM transactions WHERE id = ?').get(txId) as { total_cents: number | null } | undefined;
  if (!tx || tx.total_cents === null) return;
  const { s } = db.prepare(
    'SELECT COALESCE(SUM(amount_cents), 0) AS s FROM transaction_lines WHERE transaction_id = ? AND position > 0',
  ).get(txId) as { s: number };
  db.prepare('UPDATE transaction_lines SET amount_cents = ? WHERE transaction_id = ? AND position = 0').run(tx.total_cents - s, txId);
}

/** Zieht alle Teilzeilen nach, die auf die angegebenen Teilzeilen zeigen. Ketten sind verboten, eine Ebene reicht. */
function refreshDependents(db: Db, lineIds: readonly number[]): void {
  if (lineIds.length === 0) return;
  const deps = db.prepare(
    `SELECT id, transaction_id, linked_line_id FROM transaction_lines WHERE linked_line_id IN (${placeholders(lineIds.length)})`,
  ).all(...lineIds) as { id: number; transaction_id: number; linked_line_id: number }[];
  const affected = new Set<number>();
  for (const dep of deps) {
    db.prepare(
      'UPDATE transaction_lines SET amount_cents = -(SELECT amount_cents FROM transaction_lines WHERE id = ?) WHERE id = ?',
    ).run(dep.linked_line_id, dep.id);
    affected.add(dep.transaction_id);
  }
  for (const txId of affected) refreshRest(db, txId);
}

export function dependentTransactionIds(db: Db, transactionIds: readonly number[]): number[] {
  if (transactionIds.length === 0) return [];
  const ph = placeholders(transactionIds.length);
  const rows = db.prepare(
    `SELECT DISTINCT dep.transaction_id AS id
       FROM transaction_lines dep
       JOIN transaction_lines target ON dep.linked_line_id = target.id
      WHERE target.transaction_id IN (${ph}) AND dep.transaction_id NOT IN (${ph})
      ORDER BY dep.transaction_id`,
  ).all(...transactionIds, ...transactionIds) as { id: number }[];
  return rows.map((r) => r.id);
}

export function createTransaction(db: Db, input: TransactionInput): Transaction {
  return db.transaction((): Transaction => {
    validateHeader(db, input);
    const lines = resolveLines(db, input, null);
    const info = db.prepare(
      `INSERT INTO transactions (date, date_is_estimated, account_id, text, note, total_cents, is_correction)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(input.date, input.dateIsEstimated ? 1 : 0, input.accountId, input.text, input.note ?? '', input.totalCents ?? null,
      input.isCorrection ? 1 : 0);
    const txId = Number(info.lastInsertRowid);
    const lineIds = writeLines(db, txId, lines);
    refreshDependents(db, lineIds);
    return getTransaction(db, txId);
  })();
}

export function updateTransaction(db: Db, id: number, input: TransactionInput): Transaction {
  return db.transaction((): Transaction => {
    getTransaction(db, id);
    validateHeader(db, input);
    const existing = (db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ?').all(id) as { id: number }[])
      .map((r) => r.id);
    const existingSet = new Set(existing);
    const seen = new Set<number>();
    for (const line of input.lines) {
      if (line.id === undefined) continue;
      if (!existingSet.has(line.id)) throw new InvalidTransactionError('Eine Teilzeile gehört nicht zu dieser Buchung.');
      if (seen.has(line.id)) throw new InvalidTransactionError('Eine Teilzeile ist doppelt angegeben.');
      seen.add(line.id);
    }
    const lines = resolveLines(db, input, id);
    db.prepare(
      `UPDATE transactions SET date = ?, date_is_estimated = ?, account_id = ?, text = ?, note = ?, total_cents = ?,
              is_correction = COALESCE(?, is_correction),
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?`,
    ).run(input.date, input.dateIsEstimated ? 1 : 0, input.accountId, input.text, input.note ?? '', input.totalCents ?? null,
      input.isCorrection === undefined ? null : input.isCorrection ? 1 : 0, id);
    for (const lineId of existing) {
      if (!seen.has(lineId)) db.prepare('DELETE FROM transaction_lines WHERE id = ?').run(lineId);
    }
    const lineIds = writeLines(db, id, lines);
    refreshRest(db, id);
    refreshDependents(db, lineIds);
    return getTransaction(db, id);
  })();
}

/**
 * Herkunft aus Excel setzen. Ein Tombstone mit gleichem Schlüssel wird dabei aufgehoben.
 * Gehört die Excel-Nummer noch einer anderen Buchung, wird nichts überschrieben: die Operation schlägt fehl.
 */
export function setImportSource(db: Db, txId: number, source: ImportSourceInput): void {
  const holder = db.prepare(
    'SELECT transaction_id FROM import_sources WHERE month = ? AND excel_nr = ? AND transaction_id <> ?',
  ).get(source.month, source.excelNr, txId);
  if (holder) throw new InvalidTransactionError('Die Excel-Nummer gehört schon zu einer anderen Buchung.');
  db.prepare('DELETE FROM import_tombstones WHERE month = ? AND excel_nr = ?').run(source.month, source.excelNr);
  // Sagt die Quelle nichts zur Teilung, bleibt das bisherige Merkmal erhalten.
  const old = db.prepare('SELECT split FROM import_sources WHERE transaction_id = ?').get(txId) as { split: number } | undefined;
  const split = source.split ?? old?.split === 1;
  db.prepare(
    `INSERT OR REPLACE INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at, split)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(txId, source.fileName, source.sheetName, source.month, source.excelNr, source.lastImported, new Date().toISOString(), split ? 1 : 0);
}

/** Merkt sich eine Excel-Zeile, die nicht (mehr) als Buchung übernommen werden soll. */
export function writeTombstone(db: Db, month: string, excelNr: number, lastImported: string): void {
  db.prepare(
    'INSERT OR REPLACE INTO import_tombstones (month, excel_nr, last_imported, deleted_at) VALUES (?, ?, ?, ?)',
  ).run(month, excelNr, lastImported, new Date().toISOString());
}

/** Verknüpft eine Teilzeile mit der Teilzeile der Excel-Buchung (month, excelNr) mit passender Kategorie. */
export function linkLine(db: Db, lineId: number, ref: LinkRef): void {
  const own = db.prepare('SELECT transaction_id FROM transaction_lines WHERE id = ?').get(lineId) as { transaction_id: number };
  const target = db.prepare(
    `SELECT l.id, l.amount_cents
       FROM transaction_lines l JOIN import_sources s ON s.transaction_id = l.transaction_id
      WHERE s.month = ? AND s.excel_nr = ? AND l.category_id = ? AND l.transaction_id <> ?
      ORDER BY l.id LIMIT 1`,
  ).get(ref.month, ref.excelNr, ref.categoryId, own.transaction_id) as { id: number; amount_cents: number } | undefined;
  if (!target) throw new InvalidLinkError('Die verknüpfte Teilzeile wurde nicht gefunden.');
  db.prepare('UPDATE transaction_lines SET linked_line_id = ?, amount_cents = ? WHERE id = ?')
    .run(target.id, -target.amount_cents, lineId);
  refreshRest(db, own.transaction_id);
}

export function deleteTransaction(db: Db, id: number): void {
  db.transaction((): void => {
    getTransaction(db, id);
    const source = db.prepare(
      'SELECT month, excel_nr, last_imported FROM import_sources WHERE transaction_id = ?',
    ).get(id) as { month: string; excel_nr: number; last_imported: string } | undefined;
    if (source) writeTombstone(db, source.month, source.excel_nr, source.last_imported);
    db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  })();
}
