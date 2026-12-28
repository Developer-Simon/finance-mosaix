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
interface LinkRow { deposit_id: number; transaction_id: number; role: DepositRole; date: string; total: number; amount_cents: number | null }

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
  // Anteil dieses Festgelds, sonst der Betrag der ganzen Buchung (Summe ihrer Teilzeilen).
  const links = (db.prepare(
    `SELECT dl.deposit_id, dl.transaction_id, dl.role, t.date, dl.amount_cents,
            (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) AS total
       FROM deposit_links dl JOIN transactions t ON t.id = dl.transaction_id
      WHERE dl.deposit_id = ? ORDER BY t.date, t.id`,
  ).all(row.id) as LinkRow[]).map((r): DepositLink => ({
    depositId: r.deposit_id, transactionId: r.transaction_id, role: r.role, date: r.date,
    cents: r.amount_cents ?? r.total, shared: r.amount_cents !== null,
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

/** Kennung → Festgeld. `Deposit` selbst trägt sie nicht, damit sie nicht über HTTP geht. */
export function depositsByContractRef(db: Db): Map<string, { id: number; name: string }> {
  const rows = db.prepare('SELECT id, name, contract_ref FROM deposits WHERE contract_ref IS NOT NULL')
    .all() as { id: number; name: string; contract_ref: string }[];
  return new Map(rows.map((r) => [r.contract_ref, { id: r.id, name: r.name }]));
}

/** Alle Festgelder zu einem Excel-Namen: die Aliase, sonst die Festgelder mit gleichem Namen. */
export function depositsByExcelName(db: Db, name: string): Deposit[] {
  const clean = name.trim();
  const viaAlias = db.prepare(
    `SELECT d.* FROM deposit_aliases a JOIN deposits d ON d.id = a.deposit_id WHERE a.source_name = ? COLLATE NOCASE ORDER BY d.id`,
  ).all(clean) as DepositRow[];
  const rows = viaAlias.length > 0
    ? viaAlias
    : db.prepare('SELECT * FROM deposits WHERE name = ? COLLATE NOCASE ORDER BY id').all(clean) as DepositRow[];
  return rows.map(toDeposit);
}

/** Findet ein Festgeld über den Excel-Namen, aber nur, wenn es genau eines gibt. */
export function findDepositByExcelName(db: Db, name: string): Deposit | null {
  const found = depositsByExcelName(db, name);
  return found.length === 1 ? found[0]! : null;
}

/** Anzahl der Festgelder, auf die ein Excel-Name zeigt. */
function aliasTargetCount(db: Db, name: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE').get(name) as { n: number }).n;
}

/** Hat der Name mindestens zwei Ziele, kommt ein weiteres dazu; sonst ersetzt das Ziel den bisherigen Alias. */
export function saveDepositAlias(db: Db, name: string, depositId: number): void {
  if (aliasTargetCount(db, name) >= 2) {
    db.prepare('INSERT OR IGNORE INTO deposit_aliases (source_name, deposit_id) VALUES (?, ?)').run(name, depositId);
    return;
  }
  db.prepare('DELETE FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE').run(name);
  db.prepare('INSERT INTO deposit_aliases (source_name, deposit_id) VALUES (?, ?)').run(name, depositId);
}

/** Alle Stände eines Excel-Namens, Monat → Wert. */
export function sumStandsOf(db: Db, name: string): Map<string, BalanceValue> {
  const rows = db.prepare('SELECT month, excel_cents, excel_expression FROM deposit_sum_stands WHERE source_name = ? COLLATE NOCASE')
    .all(name.trim()) as { month: string; excel_cents: number; excel_expression: string | null }[];
  return new Map(rows.map((r) => [r.month, { cents: r.excel_cents, expression: r.excel_expression }]));
}

/** Die ganze Tabelle der Summenstände, für den Undo-Schritt. */
export function snapshotSumStands(db: Db): Row[] {
  return db.prepare('SELECT * FROM deposit_sum_stands').all() as Row[];
}

export function restoreSumStands(db: Db, rows: readonly Row[]): void {
  db.prepare('DELETE FROM deposit_sum_stands').run();
  for (const row of rows) insertRow(db, 'deposit_sum_stands', row);
}

export const isDepositOp = (op: LedgerOp | DepositOp): op is DepositOp =>
  op.type === 'saveDeposit' || op.type === 'deleteDeposit' || op.type === 'setDepositStand'
  || op.type === 'linkDeposit' || op.type === 'unlinkDeposit' || op.type === 'setDepositAlias'
  || op.type === 'setDepositAliases' || op.type === 'setDepositSumStand'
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
    if ('depositId' in op && op.depositId !== undefined) ids.add(op.depositId);
    if (op.type === 'setDepositAliases') for (const id of op.depositIds) ids.add(id);
    // Alle heutigen Ziele des neuen Namens verlieren oder behalten ihn gemeinsam.
    if (op.type === 'saveDeposit' || op.type === 'setDepositAlias' || op.type === 'setDepositAliases') {
      for (const id of aliasTargetIds(db, op.name)) ids.add(id);
    }
    // Ein Umbenennen legt den bisherigen Namen als Alias an und kann dabei dessen Ziele verdrängen.
    if (op.type === 'saveDeposit' && op.depositId !== undefined) {
      const current = db.prepare('SELECT name FROM deposits WHERE id = ?').get(op.depositId) as { name: string } | undefined;
      if (current) for (const id of aliasTargetIds(db, current.name)) ids.add(id);
    }
    // Ein Bankkonto, das zum Festgeld wird, verdrängt die Aliase seines Namens und seiner Bank-Aliase.
    if (op.type === 'savingsToDeposit') {
      const bank = db.prepare('SELECT name FROM bank_accounts WHERE id = ?').get(op.bankAccountId) as { name: string } | undefined;
      const aliases = db.prepare('SELECT source_name FROM bank_account_aliases WHERE bank_account_id = ?')
        .all(op.bankAccountId) as { source_name: string }[];
      for (const name of [...(bank ? [bank.name] : []), ...aliases.map((a) => a.source_name)]) {
        for (const id of aliasTargetIds(db, name)) ids.add(id);
      }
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

/** Festgelder, die ein Excel-Name heute als Alias haben. */
function aliasTargetIds(db: Db, name: string): number[] {
  return (db.prepare('SELECT deposit_id FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE')
    .all(name.trim()) as { deposit_id: number }[]).map((r) => r.deposit_id);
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
    // Ohne contractRef bleibt die Kennung unverändert.
    const refSql = op.contractRef === undefined ? '' : ', contract_ref = ?';
    const refValues = op.contractRef === undefined ? [] : [op.contractRef];
    db.prepare(
      `UPDATE deposits SET name = ?, principal_cents = ?, rate_milli = ?, start_date = ?, term_months = ?,
              interest_mode = ?, closed_on = ?, saving_cents = ?, saving_every = ?${refSql} WHERE id = ?`,
    ).run(...values, ...refValues, op.depositId);
    if (current.name !== name) {
      // Der alte Name bleibt als Alias erhalten, damit alte Excel-Zeilen zugeordnet werden.
      saveDepositAlias(db, current.name, op.depositId);
    }
  } else {
    const sortOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM deposits').get() as { next: number }).next;
    db.prepare(
      `INSERT INTO deposits (id, name, principal_cents, rate_milli, start_date, term_months, interest_mode, closed_on, saving_cents, saving_every, sort_order, contract_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(op.depositId, ...values, sortOrder, op.contractRef ?? null);
  }
  // Ein Alias, der jetzt dem Namen entspricht, wird entfernt. Nur bei Neuanlage oder geändertem Namen,
  // sonst löscht ein Speichern (etwa das Beenden im Import) einen gerade gesetzten Alias.
  // Hat der Name mehrere Ziele, bleiben sie gemeinsam.
  if ((!current || current.name !== name) && aliasTargetCount(db, name) < 2) {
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
  const total = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM transaction_lines WHERE transaction_id = ?')
    .get(op.transactionId) as { total: number }).total;
  const others = db.prepare('SELECT amount_cents FROM deposit_links WHERE transaction_id = ? AND deposit_id <> ?')
    .all(op.transactionId, op.depositId) as { amount_cents: number | null }[];
  const cents = op.cents ?? null;
  // Eine ganze Buchung gehört nur einem Festgeld; Anteile brauchen selbst Anteile.
  if (others.length > 0 && (cents === null || others.some((o) => o.amount_cents === null))) throw new BookingLinkedError();
  let stored: number | null = null;
  if (cents !== null) {
    if (!Number.isInteger(cents) || cents === 0 || Math.sign(cents) !== Math.sign(total)) throw new InvalidDepositError('The share is invalid.');
    const sum = others.reduce((acc, o) => acc + (o.amount_cents ?? 0), 0) + cents;
    if (Math.abs(sum) > Math.abs(total)) throw new InvalidDepositError('The share is invalid.');
    // Ein Anteil, der die ganze Buchung ist, bleibt wie eine ganze Buchung.
    if (others.length > 0 || cents !== total) stored = cents;
  }
  db.prepare('INSERT OR REPLACE INTO deposit_links (transaction_id, deposit_id, role, amount_cents) VALUES (?, ?, ?, ?)')
    .run(op.transactionId, op.depositId, op.role, stored);
}

function setDepositAliases(db: Db, op: Extract<DepositOp, { type: 'setDepositAliases' }>): void {
  for (const id of op.depositIds) {
    if (!db.prepare('SELECT 1 FROM deposits WHERE id = ?').get(id)) throw new NotFoundError('The deposit was not found.');
  }
  const name = op.name.trim();
  db.prepare('DELETE FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE').run(name);
  for (const id of op.depositIds) db.prepare('INSERT OR IGNORE INTO deposit_aliases (source_name, deposit_id) VALUES (?, ?)').run(name, id);
}

function setDepositSumStand(db: Db, op: Extract<DepositOp, { type: 'setDepositSumStand' }>): void {
  assertValue(op.excel);
  const name = op.name.trim();
  if (op.excel === null) {
    db.prepare('DELETE FROM deposit_sum_stands WHERE source_name = ? COLLATE NOCASE AND month = ?').run(name, op.month);
    return;
  }
  db.prepare('INSERT OR REPLACE INTO deposit_sum_stands (source_name, month, excel_cents, excel_expression) VALUES (?, ?, ?, ?)')
    .run(name, op.month, op.excel.cents, op.excel.expression);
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
  else if (op.type === 'setDepositAliases') setDepositAliases(db, op);
  else if (op.type === 'setDepositSumStand') setDepositSumStand(db, op);
  else if (op.type === 'unlinkDeposit' && op.depositId !== undefined) {
    db.prepare('DELETE FROM deposit_links WHERE transaction_id = ? AND deposit_id = ?').run(op.transactionId, op.depositId);
  } else if (op.type === 'unlinkDeposit') db.prepare('DELETE FROM deposit_links WHERE transaction_id = ?').run(op.transactionId);
}
