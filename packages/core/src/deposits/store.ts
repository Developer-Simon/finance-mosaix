import { insertRow } from '../balances/store';
import type { Db } from '../db/database';
import { BookingLinkedError, InvalidDepositError, NotFoundError, DuplicateNameError } from '../errors';
import { normalizeName } from '../ledger/accounts';
import type { BalanceValue, LedgerOp } from '../ledger/types';
import { MAX_ABS_CENTS } from '../money';
import type { Deposit, DepositData, DepositOp, DepositRole, DepositStand, DepositLink, DepositTerms, InterestMode, StandSource } from './types';

type Row = Record<string, unknown>;

interface DepositRow {
  id: number; name: string; principal_cents: number | null; rate_milli: number | null; start_date: string | null;
  term_months: number | null; interest_mode: InterestMode | null; saving_cents: number | null; saving_every: 1 | 3 | 12 | null; closed_on: string | null; sort_order: number;
}
interface StandRow { kind: DepositStand['kind']; month: string; amount_cents: number | null; expression: string | null; source: StandSource; excel_cents: number | null; excel_expression: string | null }
interface LinkRow { deposit_id: number; transaction_id: number; role: DepositRole; date: string; cents: number }

const INTEREST_MODES: readonly InterestMode[] = ['end', 'compound', 'payout'];
const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(', ');

/** Prüft ein Datum YYYY-MM-DD; ungültige Tage wie 2026-02-30 laufen in Date über und fallen hier durch. */
function isIsoDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function assertCents(cents: number): void {
  if (!Number.isInteger(cents) || cents < 0 || cents > MAX_ABS_CENTS) throw new InvalidDepositError('The amount is invalid.');
}

export function assertTerms(terms: DepositTerms): void {
  assertCents(terms.principalCents);
  const { saving } = terms;
  if (saving !== undefined) {
    assertCents(saving.cents);
    if (saving.cents < 1) throw new InvalidDepositError('The rate must be positive.');
    if (![1, 3, 12].includes(saving.everyMonths)) throw new InvalidDepositError('The rhythm is invalid.');
    if (terms.mode !== 'compound') throw new InvalidDepositError('A savings plan credits its interest yearly.');
  }
  if (saving === undefined && terms.principalCents < 1) throw new InvalidDepositError('The principal must be positive.');
  if (!Number.isInteger(terms.rateMilli) || terms.rateMilli < 0 || terms.rateMilli > 100_000) {
    throw new InvalidDepositError('The interest rate is invalid.');
  }
  if (!Number.isInteger(terms.months) || terms.months < (saving === undefined ? 1 : 0) || terms.months > 360) throw new InvalidDepositError('The term is invalid.');
  if (!isIsoDate(terms.start)) throw new InvalidDepositError('The start date is invalid.');
  if (!INTEREST_MODES.includes(terms.mode)) throw new InvalidDepositError('The interest mode is invalid.');
}

function assertValue(value: BalanceValue | null | undefined): void {
  if (value) assertCents(value.cents);
}

const toDeposit = (row: DepositRow): Deposit => ({
  id: row.id,
  name: row.name,
  terms: row.principal_cents === null || row.rate_milli === null || row.start_date === null
    || row.term_months === null || row.interest_mode === null
    ? null
    : {
      principalCents: row.principal_cents, rateMilli: row.rate_milli, start: row.start_date, months: row.term_months, mode: row.interest_mode,
      ...(row.saving_cents !== null && row.saving_every !== null ? { saving: { cents: row.saving_cents, everyMonths: row.saving_every } } : {}),
    },
  closedOn: row.closed_on,
  sortOrder: row.sort_order,
});

const toStand = (row: StandRow): DepositStand => ({
  month: row.month,
  value: row.amount_cents === null ? null : { cents: row.amount_cents, expression: row.expression },
  source: row.source,
  excel: row.excel_cents === null ? null : { cents: row.excel_cents, expression: row.excel_expression },
  ...(row.kind ? { kind: row.kind } : {}),
});

function loadDeposit(db: Db, row: DepositRow): DepositData {
  const stands = (db.prepare(
    `SELECT month, amount_cents, expression, source, excel_cents, excel_expression, kind
       FROM deposit_stands WHERE deposit_id = ? ORDER BY month`,
  ).all(row.id) as StandRow[]).map(toStand);
  // Betrag einer Buchung: Summe ihrer Teilzeilen.
  const links = (db.prepare(
    `SELECT dl.deposit_id, dl.transaction_id, dl.role, t.date,
            (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) AS cents
       FROM deposit_links dl JOIN transactions t ON t.id = dl.transaction_id
      WHERE dl.deposit_id = ? ORDER BY t.date, t.id`,
  ).all(row.id) as LinkRow[]).map((r): DepositLink => ({
    depositId: r.deposit_id, transactionId: r.transaction_id, role: r.role, date: r.date, cents: r.cents,
  }));
  return { deposit: toDeposit(row), stands, links };
}

export function nextDepositId(db: Db): number {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next FROM deposits').get() as { next: number };
  return row.next;
}

export function listDeposits(db: Db): DepositData[] {
  const rows = db.prepare('SELECT * FROM deposits ORDER BY sort_order, id').all() as DepositRow[];
  return rows.map((row) => loadDeposit(db, row));
}

export function getDeposit(db: Db, id: number): DepositData {
  const row = db.prepare('SELECT * FROM deposits WHERE id = ?').get(id) as DepositRow | undefined;
  if (!row) throw new NotFoundError('The deposit was not found.');
  return loadDeposit(db, row);
}

/** Findet ein Festgeld über einen früheren Namen (Alias), danach über den aktuellen Namen. */
export function findDepositByExcelName(db: Db, name: string): Deposit | null {
  const clean = name.trim();
  const viaAlias = db.prepare(
    `SELECT d.* FROM deposit_aliases a JOIN deposits d ON d.id = a.deposit_id WHERE a.source_name = ? COLLATE NOCASE`,
  ).get(clean) as DepositRow | undefined;
  const row = viaAlias ?? db.prepare('SELECT * FROM deposits WHERE name = ? COLLATE NOCASE').get(clean) as DepositRow | undefined;
  return row ? toDeposit(row) : null;
}

export function saveDepositAlias(db: Db, name: string, depositId: number): void {
  db.prepare('INSERT OR REPLACE INTO deposit_aliases (source_name, deposit_id) VALUES (?, ?)').run(name, depositId);
}

export const isDepositOp = (op: LedgerOp | DepositOp): op is DepositOp =>
  op.type === 'saveDeposit' || op.type === 'deleteDeposit' || op.type === 'setDepositStand'
  || op.type === 'linkDeposit' || op.type === 'unlinkDeposit' || op.type === 'setDepositAlias'
  || op.type === 'linkNewBooking' || op.type === 'depositToSavings' || op.type === 'savingsToDeposit';

/**
 * Umfang der Festgelder eines Batches: Ids aus den Operationen, die Festgelder der betroffenen Buchungen
 * und das Festgeld, dessen Alias der neue Name eines Festgelds wird (es verliert den Alias).
 * Muss vor dem Anwenden des Batches aufgerufen werden.
 */
export function depositScope(db: Db, ops: readonly (LedgerOp | DepositOp)[], transactionIds: readonly number[]): number[] {
  const ids = new Set<number>();
  const txIds = new Set<number>(transactionIds);
  for (const op of ops) {
    if (!isDepositOp(op)) continue;
    if (op.type === 'unlinkDeposit' || op.type === 'linkDeposit') txIds.add(op.transactionId);
    if (op.type !== 'unlinkDeposit') ids.add(op.depositId);
    if (op.type === 'saveDeposit' || op.type === 'setDepositAlias') {
      // Das Festgeld, dessen Alias dem neuen Namen gleicht, verliert ihn.
      const alias = db.prepare('SELECT deposit_id FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE')
        .get(op.name.trim()) as { deposit_id: number } | undefined;
      if (alias) ids.add(alias.deposit_id);
    }
  }
  if (txIds.size > 0) {
    const list = [...txIds];
    const rows = db.prepare(`SELECT DISTINCT deposit_id FROM deposit_links WHERE transaction_id IN (${placeholders(list.length)})`)
      .all(...list) as { deposit_id: number }[];
    for (const row of rows) ids.add(row.deposit_id);
  }
  return [...ids];
}

export type DepositSnapshot = Map<number, { deposit: Row; stands: Row[]; links: Row[]; aliases: Row[] } | null>;

export function snapshotDeposits(db: Db, ids: readonly number[]): DepositSnapshot {
  const result: DepositSnapshot = new Map();
  for (const id of new Set(ids)) {
    const deposit = db.prepare('SELECT * FROM deposits WHERE id = ?').get(id) as Row | undefined;
    if (!deposit) {
      result.set(id, null);
      continue;
    }
    result.set(id, {
      deposit,
      stands: db.prepare('SELECT * FROM deposit_stands WHERE deposit_id = ?').all(id) as Row[],
      links: db.prepare('SELECT * FROM deposit_links WHERE deposit_id = ?').all(id) as Row[],
      aliases: db.prepare('SELECT * FROM deposit_aliases WHERE deposit_id = ?').all(id) as Row[],
    });
  }
  return result;
}

/** Löscht die Festgelder des Snapshots und schreibt sie zurück. Aufrufer hält die Transaktion und ruft das nach den Buchungen auf. */
export function restoreDeposits(db: Db, snap: DepositSnapshot): void {
  const ids = [...snap.keys()];
  if (ids.length > 0) db.prepare(`DELETE FROM deposits WHERE id IN (${placeholders(ids.length)})`).run(...ids);
  for (const entry of snap.values()) {
    if (!entry) continue;
    insertRow(db, 'deposits', entry.deposit);
    for (const row of entry.stands) insertRow(db, 'deposit_stands', row);
    for (const row of entry.links) insertRow(db, 'deposit_links', row);
    for (const row of entry.aliases) insertRow(db, 'deposit_aliases', row);
  }
}

function saveDeposit(db: Db, op: Extract<DepositOp, { type: 'saveDeposit' }>): void {
  const name = normalizeName(op.name);
  if (op.terms) assertTerms(op.terms);
  if (op.closedOn !== null && !isIsoDate(op.closedOn)) throw new InvalidDepositError('The closing date is invalid.');
  const clash = db.prepare('SELECT 1 FROM deposits WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, op.depositId);
  if (clash) throw new DuplicateNameError('A deposit with this name already exists.');

  const current = db.prepare('SELECT name FROM deposits WHERE id = ?').get(op.depositId) as { name: string } | undefined;
  const terms = op.terms;
  const values = [
    name, terms?.principalCents ?? null, terms?.rateMilli ?? null, terms?.start ?? null,
    terms?.months ?? null, terms?.mode ?? null, op.closedOn,
    terms?.saving?.cents ?? null, terms?.saving?.everyMonths ?? null,
  ];
  if (current) {
    db.prepare(
      `UPDATE deposits SET name = ?, principal_cents = ?, rate_milli = ?, start_date = ?, term_months = ?,
              interest_mode = ?, closed_on = ?, saving_cents = ?, saving_every = ? WHERE id = ?`,
    ).run(...values, op.depositId);
    if (current.name !== name) {
      // Der alte Name bleibt als Alias erhalten, damit alte Excel-Zeilen zugeordnet werden.
      saveDepositAlias(db, current.name, op.depositId);
    }
  } else {
    const sortOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM deposits').get() as { next: number }).next;
    db.prepare(
      `INSERT INTO deposits (id, name, principal_cents, rate_milli, start_date, term_months, interest_mode, closed_on, saving_cents, saving_every, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(op.depositId, ...values, sortOrder);
  }
  // Ein Alias, der jetzt dem Namen entspricht, wird entfernt. Nur bei Neuanlage oder geändertem Namen,
  // sonst löscht ein Speichern (etwa das Beenden im Import) einen gerade gesetzten Alias.
  if (!current || current.name !== name) {
    db.prepare('DELETE FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE').run(name);
  }
}

function setDepositStand(db: Db, op: Extract<DepositOp, { type: 'setDepositStand' }>): void {
  assertValue(op.value);
  assertValue(op.excel);
  const exists = db.prepare('SELECT 1 FROM deposits WHERE id = ?').get(op.depositId);
  if (!exists) throw new NotFoundError('The deposit was not found.');
  // excel undefined lässt den Excel-Wert stehen, null löscht ihn.
  const current = db.prepare('SELECT excel_cents, excel_expression, kind FROM deposit_stands WHERE deposit_id = ? AND month = ?')
    .get(op.depositId, op.month) as { excel_cents: number | null; excel_expression: string | null; kind: DepositStand['kind'] } | undefined;
  const keptExcel = current && current.excel_cents !== null ? { cents: current.excel_cents, expression: current.excel_expression } : null;
  const excel = op.excel === undefined ? keptExcel : op.excel;
  if (op.value === null && excel === null) {
    db.prepare('DELETE FROM deposit_stands WHERE deposit_id = ? AND month = ?').run(op.depositId, op.month);
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO deposit_stands (deposit_id, month, amount_cents, expression, source, excel_cents, excel_expression, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(op.depositId, op.month, op.value?.cents ?? null, op.value?.expression ?? null, op.source,
    excel?.cents ?? null, excel?.expression ?? null, op.kind === undefined ? current?.kind ?? null : op.kind);
}

function linkDeposit(db: Db, op: Extract<DepositOp, { type: 'linkDeposit' }>): void {
  const deposit = db.prepare('SELECT 1 FROM deposits WHERE id = ?').get(op.depositId);
  const transaction = db.prepare('SELECT 1 FROM transactions WHERE id = ?').get(op.transactionId);
  if (!deposit || !transaction) throw new NotFoundError('The deposit or the booking was not found.');
  const owner = db.prepare('SELECT deposit_id FROM deposit_links WHERE transaction_id = ?').get(op.transactionId) as { deposit_id: number } | undefined;
  if (owner && owner.deposit_id !== op.depositId) throw new BookingLinkedError();
  db.prepare('INSERT OR REPLACE INTO deposit_links (transaction_id, deposit_id, role) VALUES (?, ?, ?)')
    .run(op.transactionId, op.depositId, op.role);
}

function setDepositAlias(db: Db, op: Extract<DepositOp, { type: 'setDepositAlias' }>): void {
  const exists = db.prepare('SELECT 1 FROM deposits WHERE id = ?').get(op.depositId);
  if (!exists) throw new NotFoundError('The deposit was not found.');
  // Gehört der Name einem anderen Festgeld, wechselt er (source_name ist Primärschlüssel).
  saveDepositAlias(db, op.name.trim(), op.depositId);
}

/** Schreibt eine Festgeld-Operation. Liest keine Operations-Id. Umwandlungen laufen über convert.ts. */
export function applyDepositOp(db: Db, op: Exclude<DepositOp, { type: 'linkNewBooking' | 'depositToSavings' | 'savingsToDeposit' }>): void {
  if (op.type === 'saveDeposit') saveDeposit(db, op);
  else if (op.type === 'deleteDeposit') {
    const result = db.prepare('DELETE FROM deposits WHERE id = ?').run(op.depositId);
    if (result.changes === 0) throw new NotFoundError('The deposit was not found.');
  } else if (op.type === 'setDepositStand') setDepositStand(db, op);
  else if (op.type === 'linkDeposit') linkDeposit(db, op);
  else if (op.type === 'setDepositAlias') setDepositAlias(db, op);
  else db.prepare('DELETE FROM deposit_links WHERE transaction_id = ?').run(op.transactionId);
}
