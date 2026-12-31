import { insertRow } from '../balances/store';
import type { Db } from '../db/database';
import { DuplicateNameError, InvalidTradeError, NotFoundError } from '../errors';
import { normalizeName } from '../ledger/accounts';
import type { LedgerOp } from '../ledger/types';
import { MAX_ABS_CENTS } from '../money';
import { assertCovered, sortTrades } from './calc';
import {
  UNITS_PER_SHARE, type Broker, type Depot, type ExcelMark, type MonthPrice, type PortfolioOp, type PriceSource, type PriceValue, type Security,
  type SecurityData, type Trade, type TradeInput, type TradeKind, type TradeOrigin, type TradeSource,
} from './types';

type Row = Record<string, unknown>;
interface SecurityRow { id: number; name: string; isin: string | null; symbol: string | null; excel_code: string | null; sort_order: number }
interface TradeRow {
  id: number; security_id: number; depot_id: number | null; to_depot_id: number | null; kind: TradeKind; date: string; quantity: number; amount_cents: number | null;
  fee_cents: number; price_micro: number | null; split_new: number | null; split_old: number | null; source: TradeSource;
  estimated: number; transaction_id: number | null;
}
interface PriceRow {
  month: string; price_micro: number | null; expression: string | null; price_date: string | null; source: PriceSource;
  provider: string | null; excel_micro: number | null; excel_expression: string | null;
}

const MAX_QUANTITY = 10_000_000 * UNITS_PER_SHARE;
const MAX_MICRO = 1_000_000_000_000_000;
const KINDS: readonly TradeKind[] = ['open', 'buy', 'sell', 'dividend', 'split', 'transfer'];
const OP_TYPES: ReadonlySet<string> = new Set<PortfolioOp['type']>([
  'saveSecurity', 'deleteSecurity', 'mergeSecurity', 'saveDepot', 'deleteDepot', 'saveTrade', 'deleteTrade', 'linkTrade', 'setPrice',
  'setExcelMark', 'setSecurityAlias', 'linkNewTrade', 'setTradeOrigin', 'skipDocument', 'setDepotNumber', 'setQuantityMark',
]);
/** Operationen, die die vier Dokument-Tabellen ändern. Ihr Umfang ist immer das Dokument-Abbild. */
const DOCUMENT_OP_TYPES: ReadonlySet<string> = new Set<PortfolioOp['type']>(['setTradeOrigin', 'skipDocument', 'setDepotNumber', 'setQuantityMark']);
const DOCUMENT_TABLES = ['trade_sources', 'skipped_documents', 'depot_numbers', 'depot_quantity_marks'] as const;
const BROKERS: readonly Broker[] = ['trade_republic', 'scalable'];
const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(', ');
const clean = (value: string | null): string | null => value?.trim() || null;

const toSecurity = (r: SecurityRow): Security => ({
  id: r.id, name: r.name, isin: r.isin, symbol: r.symbol, excelCode: r.excel_code, sortOrder: r.sort_order,
});
const toTrade = (r: TradeRow): Trade => ({
  id: r.id, securityId: r.security_id, depotId: r.depot_id, kind: r.kind, date: r.date, quantity: r.quantity,
  amountCents: r.amount_cents, feeCents: r.fee_cents, priceMicro: r.price_micro,
  split: r.split_new === null || r.split_old === null ? null : { new: r.split_new, old: r.split_old },
  source: r.source, estimated: r.estimated === 1, transactionId: r.transaction_id,
  // Das Zieldepot gibt es nur bei Übertragen; bei anderen Arten bleibt das Feld weg.
  ...(r.kind === 'transfer' ? { toDepotId: r.to_depot_id } : {}),
});
const priceValue = (micro: number | null, expression: string | null): PriceValue | null => (micro === null ? null : { micro, expression });
const toPrice = (r: PriceRow): MonthPrice => ({
  month: r.month, value: priceValue(r.price_micro, r.expression), date: r.price_date, source: r.source, provider: r.provider,
  excel: priceValue(r.excel_micro, r.excel_expression),
});

const tradesOf = (db: Db, securityId: number): Trade[] =>
  sortTrades((db.prepare('SELECT * FROM trades WHERE security_id = ?').all(securityId) as TradeRow[]).map(toTrade));

function loadSecurity(db: Db, row: SecurityRow): SecurityData {
  const prices = db.prepare('SELECT * FROM security_prices WHERE security_id = ? ORDER BY month').all(row.id) as PriceRow[];
  const marks = (db.prepare('SELECT month, kind, quantity, trade_id AS tradeId FROM security_excel_marks WHERE security_id = ? ORDER BY month, kind')
    .all(row.id) as ExcelMark[]).map(({ tradeId, ...mark }): ExcelMark => (mark.kind === 'bridge' || mark.kind === 'loose' ? { ...mark, tradeId } : mark));
  return { security: toSecurity(row), trades: tradesOf(db, row.id), prices: prices.map(toPrice), marks };
}

export function nextPortfolioId(db: Db, table: 'securities' | 'depots' | 'trades'): number {
  return (db.prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS next FROM ${table}`).get() as { next: number }).next;
}

export function listSecurities(db: Db): SecurityData[] {
  return (db.prepare('SELECT * FROM securities ORDER BY sort_order, id').all() as SecurityRow[]).map((r) => loadSecurity(db, r));
}

export function getSecurity(db: Db, id: number): SecurityData {
  const row = db.prepare('SELECT * FROM securities WHERE id = ?').get(id) as SecurityRow | undefined;
  if (!row) throw new NotFoundError('The security was not found.');
  return loadSecurity(db, row);
}

export function getTrade(db: Db, id: number): Trade {
  const row = db.prepare('SELECT * FROM trades WHERE id = ?').get(id) as TradeRow | undefined;
  if (!row) throw new NotFoundError('The trade was not found.');
  return toTrade(row);
}

export function listDepots(db: Db): Depot[] {
  const rows = db.prepare('SELECT id, name, bank_account_id AS bankAccountId, archived FROM depots ORDER BY id')
    .all() as (Omit<Depot, 'archived'> & { archived: number })[];
  return rows.map((row) => ({ ...row, archived: row.archived === 1 }));
}

/**
 * Sucht nach ISIN, dann Symbol, dann Alias (Name und Kennung), dann Name.
 * Nennt der Suchbegriff eine ISIN, zählt ein Treffer mit anderer ISIN nicht.
 */
export function findSecurity(db: Db, key: { name: string; code?: string | null; isin?: string | null; symbol?: string | null }): Security | null {
  const isin = clean(key.isin ?? null)?.toUpperCase();
  const symbol = clean(key.symbol ?? null);
  const name = normalizeName(key.name);
  const usable = (row: unknown): SecurityRow | undefined => {
    const found = row as SecurityRow | undefined;
    return found && (!isin || found.isin === null || found.isin.toUpperCase() === isin) ? found : undefined;
  };
  const row = (isin ? db.prepare('SELECT * FROM securities WHERE isin = ?').get(isin) : undefined)
    ?? usable(symbol ? db.prepare('SELECT * FROM securities WHERE symbol = ? COLLATE NOCASE').get(symbol) : undefined)
    ?? usable(db.prepare(`SELECT s.* FROM security_aliases a JOIN securities s ON s.id = a.security_id
                    WHERE a.source_name = ? AND a.source_code = ?`).get(name, clean(key.code ?? null) ?? ''))
    ?? usable(db.prepare('SELECT * FROM securities WHERE name = ?').get(name));
  return row ? toSecurity(row as SecurityRow) : null;
}

/** Gemerktes aus Dokumenten: Herkunft der Vorgänge, übersprungene Dokumente, Depotnummern und Merker. */
export interface DocumentMemory {
  origins: (TradeOrigin & { tradeId: number })[];
  skipped: { broker: Broker; fingerprint: string; facts: string | null; kind: 'skipped' | 'storno' }[];
  numbers: { broker: Broker; number: string; depotId: number }[];
  marks: { depotId: number; securityId: number; difference: number }[];
}

export function loadDocumentMemory(db: Db): DocumentMemory {
  return {
    origins: db.prepare(`SELECT broker, fingerprint, part, value_date AS valueDate, trade_id AS tradeId FROM trade_sources
                         ORDER BY broker, fingerprint, part`).all() as DocumentMemory['origins'],
    skipped: db.prepare('SELECT broker, fingerprint, facts, kind FROM skipped_documents ORDER BY broker, fingerprint')
      .all() as DocumentMemory['skipped'],
    numbers: db.prepare('SELECT broker, number, depot_id AS depotId FROM depot_numbers ORDER BY broker, number').all() as DocumentMemory['numbers'],
    marks: db.prepare('SELECT depot_id AS depotId, security_id AS securityId, difference FROM depot_quantity_marks ORDER BY depot_id, security_id')
      .all() as DocumentMemory['marks'],
  };
}

export function saveSecurityAlias(db: Db, name: string, code: string | null, securityId: number): void {
  db.prepare('INSERT OR REPLACE INTO security_aliases (source_name, source_code, security_id) VALUES (?, ?, ?)')
    .run(normalizeName(name), clean(code) ?? '', securityId);
}

export const isPortfolioOp = (op: LedgerOp): op is PortfolioOp => OP_TYPES.has(op.type);

/** documents: true, wenn der Umfang ein Wertpapier oder Depot nennt oder eine Dokument-Operation im Batch steht. */
export interface PortfolioScope { securityIds: number[]; depotIds: number[]; documents: boolean }

/** Berührte Wertpapiere und Depots eines Batches. Muss vor dem Anwenden aufgerufen werden. */
export function portfolioScope(db: Db, ops: readonly LedgerOp[], transactionIds: readonly number[]): PortfolioScope {
  const securities = new Set<number>();
  const depots = new Set<number>();
  const ownerOf = (tradeId: number): void => {
    const row = db.prepare('SELECT security_id FROM trades WHERE id = ?').get(tradeId) as { security_id: number } | undefined;
    if (row) securities.add(row.security_id);
  };
  for (const op of ops) {
    if (op.type === 'savingsToDeposit') {
      const rows = db.prepare('SELECT id FROM depots WHERE bank_account_id = ?').all(op.bankAccountId) as { id: number }[];
      for (const r of rows) depots.add(r.id);
    }
    if (!isPortfolioOp(op)) continue;
    if (op.type === 'mergeSecurity') { securities.add(op.fromId); securities.add(op.intoId); }
    if (op.type === 'saveSecurity' || op.type === 'deleteSecurity' || op.type === 'setPrice' || op.type === 'setExcelMark') securities.add(op.securityId);
    if (op.type === 'setSecurityAlias') {
      // Der Alias wechselt vom bisherigen Besitzer; dessen Stand gehört zum Schritt.
      securities.add(op.securityId);
      const owner = db.prepare('SELECT security_id FROM security_aliases WHERE source_name = ? AND source_code = ?')
        .get(normalizeName(op.name), clean(op.code) ?? '') as { security_id: number } | undefined;
      if (owner) securities.add(owner.security_id);
    }
    if (op.type === 'saveTrade') securities.add(op.trade.securityId);
    if (op.type === 'saveTrade' || op.type === 'deleteTrade' || op.type === 'linkTrade') ownerOf(op.tradeId);
    if (op.type === 'saveDepot' || op.type === 'deleteDepot') depots.add(op.depotId);
    if (op.type === 'setDepotNumber') depots.add(op.depotId);
    if (op.type === 'setQuantityMark') { securities.add(op.securityId); depots.add(op.depotId); }
    if (op.type === 'setTradeOrigin') ownerOf(op.tradeId);
    // Ein Wertpapier, dessen Alias der neue Name wird, verliert den Alias.
    if (op.type === 'saveSecurity') {
      const rows = db.prepare('SELECT security_id FROM security_aliases WHERE source_name = ?').all(op.name.trim()) as { security_id: number }[];
      for (const r of rows) securities.add(r.security_id);
    }
  }
  if (transactionIds.length > 0) {
    const rows = db.prepare(`SELECT DISTINCT security_id FROM trades WHERE transaction_id IN (${placeholders(transactionIds.length)})`)
      .all(...transactionIds) as { security_id: number }[];
    for (const r of rows) securities.add(r.security_id);
  }
  const documents = ops.some((op) => isPortfolioOp(op) && DOCUMENT_OP_TYPES.has(op.type)) || securities.size > 0 || depots.size > 0;
  return { securityIds: [...securities], depotIds: [...depots], documents };
}

/** Alle Zeilen der vier Dokument-Tabellen. */
type DocumentRows = Record<(typeof DOCUMENT_TABLES)[number], Row[]>;

export interface PortfolioSnapshot {
  securities: Map<number, { security: Row; trades: Row[]; prices: Row[]; aliases: Row[]; marks: Row[] } | null>;
  depots: Map<number, Row | null>;
  /** null, wenn der Umfang keine Dokument-Tabellen berührt. */
  documents: DocumentRows | null;
}

export function snapshotPortfolio(db: Db, scope: PortfolioScope): PortfolioSnapshot {
  const rows = (table: string, id: number): Row[] => db.prepare(`SELECT * FROM ${table} WHERE security_id = ?`).all(id) as Row[];
  return {
    securities: new Map(scope.securityIds.map((id) => {
      const security = db.prepare('SELECT * FROM securities WHERE id = ?').get(id) as Row | undefined;
      return [id, security
        ? {
          security, trades: rows('trades', id), prices: rows('security_prices', id), aliases: rows('security_aliases', id),
          marks: rows('security_excel_marks', id),
        }
        : null];
    })),
    depots: new Map(scope.depotIds.map((id) => [id, (db.prepare('SELECT * FROM depots WHERE id = ?').get(id) as Row | undefined) ?? null])),
    // Der Bestand der Dokument-Tabellen ist klein; das Abbild umfasst immer alle Zeilen.
    documents: scope.documents
      ? Object.fromEntries(DOCUMENT_TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all() as Row[]])) as DocumentRows
      : null,
  };
}

/** Schreibt den Snapshot zurück. Aufrufer hält die Transaktion und ruft das nach den Buchungen auf. */
export function restorePortfolio(db: Db, snap: PortfolioSnapshot): void {
  for (const id of snap.securities.keys()) db.prepare('DELETE FROM securities WHERE id = ?').run(id);
  for (const [id, saved] of snap.depots) {
    // Bankkonten ändern sich außerhalb der Undo-Historie: fehlt das Konto inzwischen, bleibt das Depot ohne Konto.
    const bankId = saved?.bank_account_id ?? null;
    const depot: Row | null = saved && { ...saved, bank_account_id: bankId !== null && exists(db, 'bank_accounts', bankId as number) ? bankId : null };
    // Vorhandene Depots werden geändert statt ersetzt: Vorgänge anderer Wertpapiere verweisen darauf.
    if (!depot) db.prepare('DELETE FROM depots WHERE id = ?').run(id);
    else if (db.prepare('SELECT 1 FROM depots WHERE id = ?').get(id)) {
      db.prepare('UPDATE depots SET name = ?, bank_account_id = ?, archived = ? WHERE id = ?')
        .run(depot.name, depot.bank_account_id, depot.archived, id);
    } else insertRow(db, 'depots', depot);
  }
  for (const entry of snap.securities.values()) {
    if (!entry) continue;
    insertRow(db, 'securities', entry.security);
    for (const row of entry.trades) insertRow(db, 'trades', row);
    for (const row of entry.prices) insertRow(db, 'security_prices', row);
    for (const row of entry.aliases) insertRow(db, 'security_aliases', row);
    for (const row of entry.marks) insertRow(db, 'security_excel_marks', row);
  }
  if (snap.documents) {
    for (const table of DOCUMENT_TABLES) db.prepare(`DELETE FROM ${table}`).run();
    for (const table of DOCUMENT_TABLES) for (const row of snap.documents[table]) insertRow(db, table, row);
  }
}

/** Prüft ein Datum YYYY-MM-DD; ungültige Tage wie 2026-02-30 laufen in Date über und fallen hier durch. */
function isIsoDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const inRange = (value: number, min: number, max: number): boolean => Number.isSafeInteger(value) && value >= min && value <= max;

function assertTrade(t: TradeInput): void {
  const fail = (message: string): never => { throw new InvalidTradeError(message); };
  if (!KINDS.includes(t.kind)) fail('The kind of trade is invalid.');
  if (!isIsoDate(t.date)) fail('The date is invalid.');
  const moves = t.kind === 'open' || t.kind === 'buy' || t.kind === 'sell' || t.kind === 'transfer';
  if (moves ? !inRange(t.quantity, 1, MAX_QUANTITY) : t.quantity !== 0) fail('The quantity is invalid.');
  const amountMissing = t.kind === 'open' || t.kind === 'split' || t.kind === 'transfer';
  if (t.amountCents === null ? !amountMissing : t.kind === 'split' || t.kind === 'transfer' || !inRange(t.amountCents, 0, MAX_ABS_CENTS)) {
    fail('The amount is invalid.');
  }
  if (!inRange(t.feeCents, 0, MAX_ABS_CENTS)) fail('The fee is invalid.');
  if (t.priceMicro !== null && !inRange(t.priceMicro, 0, MAX_MICRO)) fail('The price is invalid.');
  const ratioOk = t.split !== null && inRange(t.split.new, 1, 10_000) && inRange(t.split.old, 1, 10_000) && t.split.new !== t.split.old;
  if (t.kind === 'split' ? !ratioOk : t.split !== null) fail('The split ratio is invalid.');
  if (t.kind === 'transfer') {
    if (t.depotId === null) fail('A transfer needs a source depot.');
    if (t.transactionId !== null) fail('A transfer has no booking.');
    if ((t.toDepotId ?? null) === t.depotId) fail('A transfer needs a target depot other than its source.');
  } else if ((t.toDepotId ?? null) !== null) {
    fail('Only a transfer has a target depot.');
  }
}

const exists = (db: Db, table: string, id: number): boolean => db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;
function assertExists(db: Db, table: string, id: number, message: string): void {
  if (!exists(db, table, id)) throw new NotFoundError(message);
}

function saveSecurity(db: Db, op: Extract<PortfolioOp, { type: 'saveSecurity' }>): void {
  const name = normalizeName(op.name);
  const isin = clean(op.isin)?.toUpperCase() ?? null;
  if (isin !== null && !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) throw new InvalidTradeError('The ISIN is invalid.');
  const clash = db.prepare('SELECT 1 FROM securities WHERE (name = ? OR isin = ?) AND id <> ?').get(name, isin, op.securityId);
  if (clash) throw new DuplicateNameError('A security with this name or ISIN already exists.', 'security');
  const current = db.prepare('SELECT name, excel_code FROM securities WHERE id = ?').get(op.securityId) as
    { name: string; excel_code: string | null } | undefined;
  const values = [name, isin, clean(op.symbol), clean(op.excelCode)];
  if (current) {
    db.prepare('UPDATE securities SET name = ?, isin = ?, symbol = ?, excel_code = ? WHERE id = ?').run(...values, op.securityId);
    // Der alte Name bleibt als Alias, damit alte Excel-Zeilen weiter zugeordnet werden.
    if (current.name !== name) saveSecurityAlias(db, current.name, current.excel_code, op.securityId);
  } else {
    const { next } = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM securities').get() as { next: number };
    db.prepare('INSERT INTO securities (id, name, isin, symbol, excel_code, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
      .run(op.securityId, ...values, next);
  }
  db.prepare('DELETE FROM security_aliases WHERE source_name = ? AND source_code = ?').run(name, clean(op.excelCode) ?? '');
}

/** Vorgänge, Kurse, Aliase, Excel-Stückzahlen und Merker wechseln zum Ziel. Bei zwei Kursen im selben Monat bleibt der des Ziels. */
function mergeSecurity(db: Db, op: Extract<PortfolioOp, { type: 'mergeSecurity' }>): void {
  if (op.fromId === op.intoId) throw new InvalidTradeError('A security cannot be merged with itself.');
  const from = getSecurity(db, op.fromId).security;
  const into = getSecurity(db, op.intoId).security;
  db.prepare('UPDATE trades SET security_id = ? WHERE security_id = ?').run(into.id, from.id);
  db.prepare('UPDATE OR IGNORE security_prices SET security_id = ? WHERE security_id = ?').run(into.id, from.id);
  db.prepare('UPDATE security_aliases SET security_id = ? WHERE security_id = ?').run(into.id, from.id);
  // Haben beide im selben Monat einen festen Bestand, bleibt ein vorhandener Ausgleich verknüpft.
  db.prepare(`UPDATE security_excel_marks AS m SET trade_id =
                (SELECT f.trade_id FROM security_excel_marks f WHERE f.security_id = ? AND f.month = m.month AND f.kind = 'bridge')
              WHERE m.security_id = ? AND m.kind = 'bridge' AND m.trade_id IS NULL`).run(from.id, into.id);
  db.prepare('UPDATE OR IGNORE security_excel_marks SET security_id = ? WHERE security_id = ?').run(into.id, from.id);
  // Ein Merker des Ziels im selben Depot bleibt; der des Quellwertpapiers fällt beim Löschen weg.
  db.prepare('UPDATE OR IGNORE depot_quantity_marks SET security_id = ? WHERE security_id = ?').run(into.id, from.id);
  db.prepare('DELETE FROM securities WHERE id = ?').run(from.id);
  db.prepare('UPDATE securities SET isin = ?, symbol = ?, excel_code = ? WHERE id = ?')
    .run(into.isin ?? from.isin, into.symbol ?? from.symbol, into.excelCode ?? from.excelCode, into.id);
  saveSecurityAlias(db, from.name, from.excelCode, into.id);
}

const assertBroker = (broker: Broker): void => {
  if (!BROKERS.includes(broker)) throw new InvalidTradeError('The broker is invalid.');
};
const assertFingerprint = (fingerprint: string): void => {
  if (fingerprint.trim() === '') throw new InvalidTradeError('The document fingerprint is invalid.');
};

function setTradeOrigin(db: Db, op: Extract<PortfolioOp, { type: 'setTradeOrigin' }>): void {
  assertExists(db, 'trades', op.tradeId, 'The trade was not found.');
  const { origin } = op;
  assertBroker(origin.broker);
  assertFingerprint(origin.fingerprint);
  if (!inRange(origin.part, 0, 1)) throw new InvalidTradeError('The origin is invalid.');
  if (origin.valueDate !== null && !isIsoDate(origin.valueDate)) throw new InvalidTradeError('The value date is invalid.');
  // Eine Herkunft gehört genau einem Vorgang; ein Neuanlegen mit gleichem Schlüssel verschiebt sie.
  db.prepare('INSERT OR REPLACE INTO trade_sources (broker, fingerprint, part, trade_id, value_date) VALUES (?, ?, ?, ?, ?)')
    .run(origin.broker, origin.fingerprint, origin.part, op.tradeId, origin.valueDate);
}

function skipDocument(db: Db, op: Extract<PortfolioOp, { type: 'skipDocument' }>): void {
  assertBroker(op.broker);
  assertFingerprint(op.fingerprint);
  if (op.kind !== 'skipped' && op.kind !== 'storno') throw new InvalidTradeError('The document kind is invalid.');
  if (!op.on) {
    db.prepare('DELETE FROM skipped_documents WHERE broker = ? AND fingerprint = ?').run(op.broker, op.fingerprint);
    return;
  }
  db.prepare('INSERT OR REPLACE INTO skipped_documents (broker, fingerprint, facts, kind) VALUES (?, ?, ?, ?)')
    .run(op.broker, op.fingerprint, clean(op.facts), op.kind);
}

function setDepotNumber(db: Db, op: Extract<PortfolioOp, { type: 'setDepotNumber' }>): void {
  assertBroker(op.broker);
  const number = op.number.trim();
  if (number === '') throw new InvalidTradeError('The depot number is invalid.');
  assertExists(db, 'depots', op.depotId, 'The depot was not found.');
  db.prepare('INSERT OR REPLACE INTO depot_numbers (broker, number, depot_id) VALUES (?, ?, ?)').run(op.broker, number, op.depotId);
}

function setQuantityMark(db: Db, op: Extract<PortfolioOp, { type: 'setQuantityMark' }>): void {
  assertExists(db, 'depots', op.depotId, 'The depot was not found.');
  assertExists(db, 'securities', op.securityId, 'The security was not found.');
  if (op.difference === null) {
    db.prepare('DELETE FROM depot_quantity_marks WHERE depot_id = ? AND security_id = ?').run(op.depotId, op.securityId);
    return;
  }
  if (!Number.isSafeInteger(op.difference) || Math.abs(op.difference) > MAX_QUANTITY) throw new InvalidTradeError('The quantity is invalid.');
  db.prepare('INSERT OR REPLACE INTO depot_quantity_marks (depot_id, security_id, difference) VALUES (?, ?, ?)')
    .run(op.depotId, op.securityId, op.difference);
}

function saveDepot(db: Db, op: Extract<PortfolioOp, { type: 'saveDepot' }>): void {
  const name = normalizeName(op.name);
  if (db.prepare('SELECT 1 FROM depots WHERE name = ? AND id <> ?').get(name, op.depotId)) {
    throw new DuplicateNameError('A depot with this name already exists.', 'depot');
  }
  if (op.bankAccountId !== null) assertExists(db, 'bank_accounts', op.bankAccountId, 'The bank account was not found.');
  db.prepare(`INSERT INTO depots (id, name, bank_account_id) VALUES (?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET name = excluded.name, bank_account_id = excluded.bank_account_id`)
    .run(op.depotId, name, op.bankAccountId);
  // Ohne Angabe bleibt der Stand; ein neues Depot ist aktiv.
  if (op.archived !== undefined) db.prepare('UPDATE depots SET archived = ? WHERE id = ?').run(op.archived ? 1 : 0, op.depotId);
}

function deleteDepot(db: Db, depotId: number): void {
  assertExists(db, 'depots', depotId, 'The depot was not found.');
  if (db.prepare('SELECT 1 FROM trades WHERE depot_id = ? OR to_depot_id = ?').get(depotId, depotId)) {
    throw new InvalidTradeError('The depot still has trades.');
  }
  db.prepare('DELETE FROM depots WHERE id = ?').run(depotId);
}

function saveTrade(db: Db, op: Extract<PortfolioOp, { type: 'saveTrade' }>): void {
  const t = op.trade;
  assertTrade(t);
  assertExists(db, 'securities', t.securityId, 'The security was not found.');
  if (t.depotId !== null) assertExists(db, 'depots', t.depotId, 'The depot was not found.');
  if (t.toDepotId ?? null) assertExists(db, 'depots', t.toDepotId as number, 'The depot was not found.');
  if (t.transactionId !== null) assertExists(db, 'transactions', t.transactionId, 'The booking was not found.');
  // Speichern löst den Excel-Verweis (siehe 016-excel-marks.ts); trade_sources bleibt unberührt.
  db.prepare('UPDATE security_excel_marks SET trade_id = NULL WHERE trade_id = ?').run(op.tradeId);
  db.prepare(
    `INSERT INTO trades (id, security_id, depot_id, to_depot_id, kind, date, quantity, amount_cents, fee_cents, price_micro,
       split_new, split_old, source, estimated, transaction_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET security_id = excluded.security_id, depot_id = excluded.depot_id, to_depot_id = excluded.to_depot_id,
       kind = excluded.kind, date = excluded.date, quantity = excluded.quantity, amount_cents = excluded.amount_cents,
       fee_cents = excluded.fee_cents, price_micro = excluded.price_micro, split_new = excluded.split_new, split_old = excluded.split_old,
       source = excluded.source, estimated = excluded.estimated, transaction_id = excluded.transaction_id`,
  ).run(op.tradeId, t.securityId, t.depotId, t.toDepotId ?? null, t.kind, t.date, t.quantity, t.amountCents, t.feeCents, t.priceMicro,
    t.split?.new ?? null, t.split?.old ?? null, t.source, t.estimated ? 1 : 0, t.transactionId);
}

function setPrice(db: Db, op: Extract<PortfolioOp, { type: 'setPrice' }>): void {
  for (const value of [op.value, op.excel]) {
    if (value && !inRange(value.micro, 1, MAX_MICRO)) throw new InvalidTradeError('The price is invalid.');
  }
  if (!isIsoDate(`${op.month}-01`)) throw new InvalidTradeError('The month is invalid.');
  if (op.date !== null && !isIsoDate(op.date)) throw new InvalidTradeError('The date is invalid.');
  assertExists(db, 'securities', op.securityId, 'The security was not found.');
  // excel undefined lässt den Excel-Wert stehen, null löscht ihn.
  const current = db.prepare('SELECT excel_micro, excel_expression FROM security_prices WHERE security_id = ? AND month = ?')
    .get(op.securityId, op.month) as { excel_micro: number | null; excel_expression: string | null } | undefined;
  const excel = op.excel === undefined ? priceValue(current?.excel_micro ?? null, current?.excel_expression ?? null) : op.excel;
  if (op.value === null && excel === null) {
    db.prepare('DELETE FROM security_prices WHERE security_id = ? AND month = ?').run(op.securityId, op.month);
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO security_prices (security_id, month, price_micro, expression, price_date, source, provider, excel_micro, excel_expression)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(op.securityId, op.month, op.value?.micro ?? null, op.value?.expression ?? null, op.date, op.source, op.provider,
    excel?.micro ?? null, excel?.expression ?? null);
}

function setExcelMark(db: Db, op: Extract<PortfolioOp, { type: 'setExcelMark' }>): void {
  if (!isIsoDate(`${op.month}-01`)) throw new InvalidTradeError('The month is invalid.');
  assertExists(db, 'securities', op.securityId, 'The security was not found.');
  if (op.quantity === null) {
    db.prepare('DELETE FROM security_excel_marks WHERE security_id = ? AND month = ? AND kind = ?').run(op.securityId, op.month, op.kind);
    return;
  }
  if (!inRange(op.quantity, op.kind === 'bridge' || op.kind === 'loose' ? 0 : 1, MAX_QUANTITY)) throw new InvalidTradeError('The quantity is invalid.');
  db.prepare('INSERT OR REPLACE INTO security_excel_marks (security_id, month, kind, quantity, trade_id) VALUES (?, ?, ?, ?, ?)')
    .run(op.securityId, op.month, op.kind, op.quantity, op.tradeId ?? null);
}

function setSecurityAlias(db: Db, op: Extract<PortfolioOp, { type: 'setSecurityAlias' }>): void {
  assertExists(db, 'securities', op.securityId, 'The security was not found.');
  saveSecurityAlias(db, op.name, op.code, op.securityId);
}

/** Schreibt eine Depot-Operation. Die Deckung der Verkäufe prüft assertPortfolio nach dem ganzen Batch. */
export function applyPortfolioOp(db: Db, op: Exclude<PortfolioOp, { type: 'linkNewTrade' }>): void {
  switch (op.type) {
    case 'saveSecurity': return saveSecurity(db, op);
    case 'deleteSecurity':
      assertExists(db, 'securities', op.securityId, 'The security was not found.');
      db.prepare('DELETE FROM securities WHERE id = ?').run(op.securityId);
      return;
    case 'mergeSecurity': return mergeSecurity(db, op);
    case 'saveDepot': return saveDepot(db, op);
    case 'deleteDepot': return deleteDepot(db, op.depotId);
    case 'saveTrade': return saveTrade(db, op);
    case 'deleteTrade':
      assertExists(db, 'trades', op.tradeId, 'The trade was not found.');
      db.prepare('DELETE FROM trades WHERE id = ?').run(op.tradeId);
      return;
    case 'linkTrade':
      assertExists(db, 'trades', op.tradeId, 'The trade was not found.');
      if (op.transactionId !== null) assertExists(db, 'transactions', op.transactionId, 'The booking was not found.');
      db.prepare('UPDATE trades SET transaction_id = ? WHERE id = ?').run(op.transactionId, op.tradeId);
      return;
    case 'setPrice': return setPrice(db, op);
    case 'setExcelMark': return setExcelMark(db, op);
    case 'setSecurityAlias': return setSecurityAlias(db, op);
    case 'setTradeOrigin': return setTradeOrigin(db, op);
    case 'skipDocument': return skipDocument(db, op);
    case 'setDepotNumber': return setDepotNumber(db, op);
    case 'setQuantityMark': return setQuantityMark(db, op);
  }
}

/** Jeder Verkauf der Wertpapiere muss gedeckt sein. Wirft OversoldError und bricht damit den Batch ab. */
export function assertPortfolio(db: Db, securityIds: readonly number[]): void {
  for (const id of securityIds) assertCovered(tradesOf(db, id));
}
