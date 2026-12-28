import type { Db } from '../db/database';
import { DuplicateNameError, NotFoundError } from '../errors';
import { normalizeName } from '../ledger/accounts';
import { findSecurity, getSecurity, listDepots } from '../portfolio/store';
import type { SecurityData } from '../portfolio/types';
import { keyOf } from './balanceReconcile';
import { planImport } from './commit';
import type { CommitRequest } from './commit';
import { positionKey } from './portfolioBlock';
import { reconcilePortfolio, shiftMonth } from './portfolioReconcile';
import type { EvidenceBooking, PortfolioAction, PositionInput, PositionPlan } from './portfolioReconcile';
import type { DiffAction, RowAction, SheetDiff } from './reconcile';
import type { ParsedPosition, ParsedSheet } from './types';

/** Depot für ein neues Wertpapier: vorhandenes Depot (Id), neues Depot mit diesem Namen oder keins. */
export type DepotChoice = number | `new:${string}` | null;
/** Ziel einer Excel-Position: vorhandenes Wertpapier, neues Wertpapier oder überspringen. */
export type PositionTarget = { securityId: number } | { create: { name: string; depot: DepotChoice } } | { skip: true };
/** key = positionKey(name, code); sheets: Blätter, in denen die Zeile steht. */
export interface PositionProposal { key: string; name: string; code: string | null; sheets: string[]; target: PositionTarget; source: 'saved' | 'name' | 'new' }
export type PositionReview = Pick<PositionPlan, 'id' | 'name' | 'opening' | 'openingMove' | 'quantities' | 'prices' | 'problem'>;
export interface PortfolioReview { positions: PositionReview[]; trades: number; prices: number }

/** Blätter der Auswahl mit ihrem gewählten Monat. */
const chosenSheets = (req: Pick<CommitRequest, 'sheets' | 'workbook'>): ParsedSheet[] => req.sheets.map((selection) => {
  const sheet = req.workbook.sheets.find((s) => s.name === selection.name);
  if (!sheet) throw new NotFoundError('The sheet was not found.');
  return { ...sheet, month: selection.month };
});

/** Summe der Teilzeilen einer Excel-Zeile. */
const excelCentsOf = (row: { lines: { cents: number }[] }): number => row.lines.reduce((sum, line) => sum + line.cents, 0);

/** Schlägt je Excel-Position ein Ziel vor. Teilen sich zwei Zeilen eines Blatts den Namen, bekommt jede die Kennung im Namen. */
export function proposePositions(db: Db, sheets: ParsedSheet[]): PositionProposal[] {
  const proposals = new Map<string, PositionProposal>();
  for (const sheet of sheets) {
    const entries = sheet.portfolio ?? [];
    const namesIn = new Map<string, number>();
    for (const entry of entries) namesIn.set(keyOf(entry.name), (namesIn.get(keyOf(entry.name)) ?? 0) + 1);
    const firstOf = new Set<string>();
    for (const entry of entries) {
      const key = positionKey(entry.name, entry.code);
      const known = proposals.get(key);
      if (known) {
        known.sheets.push(sheet.name);
        continue;
      }
      // Teilen sich mehrere Schlüssel im Blatt den Namen, behält der erste ihn; alle folgenden heißen "Name (Kennung)".
      const nameKey = keyOf(entry.name);
      const shared = (namesIn.get(nameKey) ?? 0) > 1 && firstOf.has(nameKey) && entry.code !== null;
      firstOf.add(nameKey);
      const name = shared ? `${entry.name.trim()} (${entry.code!.trim()})` : entry.name.trim();
      const hit = findSecurity(db, { name: entry.name, code: entry.code });
      const proposal: PositionProposal = hit
        ? {
          key, name, code: entry.code, sheets: [sheet.name],
          target: { securityId: hit.id }, source: keyOf(hit.name) === keyOf(entry.name) ? 'name' : 'saved',
        }
        : { key, name, code: entry.code, sheets: [sheet.name], target: { create: { name, depot: null } }, source: 'new' };
      proposals.set(key, proposal);
    }
  }
  return [...proposals.values()];
}

interface Resolved { key: string; identity: string; name: string; sheets: string[]; securityId: number | null; depot: DepotChoice }

/** Wendet die gewählten Ziele an (sonst Vorschlag) und prüft sie. Übersprungene Zeilen fallen weg. */
function resolvePositions(db: Db, sheets: ParsedSheet[], requested: Record<string, PositionTarget>): Resolved[] {
  const resolved: Resolved[] = [];
  for (const proposal of proposePositions(db, sheets)) {
    const target = requested[proposal.key] ?? proposal.target;
    if ('skip' in target) continue;
    if ('securityId' in target) {
      const security = getSecurity(db, target.securityId).security;
      resolved.push({ key: proposal.key, identity: `id:${security.id}`, name: security.name, sheets: proposal.sheets, securityId: security.id, depot: null });
      continue;
    }
    const name = normalizeName(target.create.name);
    if (db.prepare('SELECT 1 FROM securities WHERE name = ?').get(name)) {
      throw new DuplicateNameError('A security with this name already exists.');
    }
    const { depot } = target.create;
    if (typeof depot === 'number' && !listDepots(db).some((d) => d.id === depot)) {
      throw new NotFoundError('The depot was not found.');
    }
    if (typeof depot === 'string') {
      const depotName = normalizeName(depot.slice('new:'.length));
      if (listDepots(db).some((d) => keyOf(d.name) === keyOf(depotName))) {
        throw new DuplicateNameError('A depot with this name already exists.');
      }
    }
    resolved.push({ key: proposal.key, identity: `new:${keyOf(name)}`, name, sheets: proposal.sheets, securityId: null, depot });
  }
  // Zwei Zeilen desselben Blatts dürfen nicht dasselbe Wertpapier meinen. Ein Wechsel des Namens über mehrere Blätter ist erlaubt.
  for (const [index, a] of resolved.entries()) {
    for (const b of resolved.slice(index + 1)) {
      if (a.identity === b.identity && a.sheets.some((s) => b.sheets.includes(s))) {
        throw new DuplicateNameError('Two rows of one sheet cannot share a security.');
      }
    }
  }
  return resolved;
}

/** Depot eines vorhandenen Wertpapiers: das gemeinsame Depot aller Vorgänge, sonst null. */
function depotOf(data: SecurityData | null): number | null {
  if (data === null) return null;
  const depots = new Set(data.trades.map((t) => t.depotId).filter((d): d is number => d !== null));
  return depots.size === 1 ? [...depots][0]! : null;
}

/** Eingaben des Abgleichs, je Wertpapier eine Position mit den Zeilen ihrer Blätter. */
function positionInputs(db: Db, sheets: ParsedSheet[], resolved: Resolved[]): PositionInput[] {
  const groups = new Map<string, Resolved[]>();
  for (const item of resolved) groups.set(item.identity, [...(groups.get(item.identity) ?? []), item]);
  return [...groups.entries()].map(([identity, members]) => {
    const first = members[0]!;
    const data = first.securityId === null ? null : getSecurity(db, first.securityId);
    const entries = new Map<string, ParsedPosition>();
    for (const member of members) {
      for (const sheet of sheets) {
        if (!member.sheets.includes(sheet.name)) continue;
        const entry = (sheet.portfolio ?? []).find((p) => positionKey(p.name, p.code) === member.key);
        if (entry) entries.set(sheet.month!, entry);
      }
    }
    const depotId = data !== null ? depotOf(data) : typeof first.depot === 'number' ? first.depot : null;
    return { id: identity, name: first.name, data, depotId, entries };
  });
}

/** Buchung, die als Beleg taugt: keine Korrektur, kein Festgeld, kein Vorgang eines Depots. */
function eligible(db: Db, id: number): boolean {
  const row = db.prepare(`SELECT
      (SELECT is_correction FROM transactions WHERE id = ?) AS correction,
      EXISTS (SELECT 1 FROM deposit_links WHERE transaction_id = ?) AS deposit,
      EXISTS (SELECT 1 FROM trades WHERE transaction_id = ?) AS depot`).get(id, id, id) as
    { correction: number | null; deposit: number; depot: number };
  return row.correction === 0 && row.deposit === 0 && row.depot === 0;
}

/** Buchung im Buch: Datum, Text und Summe der Teilzeilen. */
function bookingOf(db: Db, id: number): { date: string; text: string; cents: number } {
  const tx = db.prepare('SELECT date, text FROM transactions WHERE id = ?').get(id) as { date: string; text: string };
  const lines = db.prepare('SELECT amount_cents AS amountCents FROM transaction_lines WHERE transaction_id = ?').all(id) as { amountCents: number }[];
  return { date: tx.date, text: tx.text, cents: lines.reduce((sum, line) => sum + line.amountCents, 0) };
}

/** Eine Entscheidung gilt, wenn sie zur Zeile passt; sonst die Vorgabe. */
function decisionOf(row: SheetDiff['rows'][number], decisions: Record<string, RowAction>): RowAction | null {
  const wanted = decisions[row.key];
  if (wanted === undefined) return row.defaultAction;
  if (wanted.startsWith('link:')) return row.links?.some((l) => l.transactionId === Number(wanted.slice(5))) ? wanted : row.defaultAction;
  return row.allowed.includes(wanted as DiffAction) ? wanted : row.defaultAction;
}

/**
 * Belege aus dem Buchungsabgleich: übernommene, verknüpfte und behaltene Buchungen sowie Excel-Zeilen, die neu entstehen.
 * Dazu alle übrigen Buchungen der Blockmonate und des Monats davor, außer Korrekturen und Buchungen mit Festgeld oder Depot-Verknüpfung.
 */
function evidenceOf(db: Db, diffs: SheetDiff[], decisions: Record<string, RowAction>, blocks: string[]): EvidenceBooking[] {
  const evidence: EvidenceBooking[] = [];
  const used = new Set<number>();
  const skipped = new Set<number>();
  for (const diff of diffs) {
    for (const row of diff.rows) {
      const action = decisionOf(row, decisions);
      if (action === null) continue;
      if (action === 'skip' || action === 'ignore' || action === 'delete') {
        if (row.transactionId !== null) skipped.add(row.transactionId);
        continue;
      }
      const excelCents = row.excel ? excelCentsOf(row.excel) : null;
      if (action === 'add') {
        if (row.excel !== null) evidence.push({ ref: `row:${row.key}`, date: `${row.month}-01`, text: row.excel.text, cents: excelCents! });
        continue;
      }
      if (action === 'take_excel' || action.startsWith('link:')) {
        const id = action === 'take_excel' ? row.transactionId : Number(action.slice('link:'.length));
        if (id === null || !eligible(db, id)) continue;
        const booking = bookingOf(db, id);
        used.add(id);
        evidence.push({ ref: id, date: booking.date, text: booking.text, cents: excelCents ?? booking.cents });
        continue;
      }
      if ((action === 'keep_app' || action === 'keep') && row.transactionId !== null && eligible(db, row.transactionId)) {
        const booking = bookingOf(db, row.transactionId);
        used.add(row.transactionId);
        evidence.push({ ref: row.transactionId, date: booking.date, text: booking.text, cents: booking.cents });
      }
    }
  }
  if (blocks.length === 0) return evidence;
  const months = [...new Set([...blocks, shiftMonth(blocks[0]!, -1)])];
  const rows = db.prepare(
    `SELECT t.id AS id, t.date AS date, t.text AS text, COALESCE(SUM(l.amount_cents), 0) AS cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.is_correction = 0 AND substr(t.date, 1, 7) IN (${months.map(() => '?').join(', ')})
        AND t.id NOT IN (SELECT transaction_id FROM deposit_links)
        AND t.id NOT IN (SELECT transaction_id FROM trades WHERE transaction_id IS NOT NULL)
      GROUP BY t.id ORDER BY t.date, t.id`,
  ).all(...months) as { id: number; date: string; text: string; cents: number }[];
  for (const row of rows) {
    if (used.has(row.id) || skipped.has(row.id)) continue;
    evidence.push({ ref: row.id, date: row.date, text: row.text, cents: row.cents });
  }
  return evidence;
}

/** Vorschau des Depots: Zeilen je Wertpapier, Anzahl der Vorgänge und Kurse, die ein Import schreiben würde. */
export function previewPortfolio(db: Db, req: Omit<CommitRequest, 'data' | 'fileName'>): PortfolioReview {
  const sheets = chosenSheets(req);
  const resolved = resolvePositions(db, sheets, req.positions ?? {});
  const blocks = [...new Set(sheets.filter((s) => s.portfolio !== null).map((s) => s.month!))].sort();
  const bookStart = (db.prepare('SELECT MIN(substr(date, 1, 7)) AS month FROM trades').get() as { month: string | null }).month;
  const { diffs } = planImport(db, req);
  const plans = reconcilePortfolio({
    positions: positionInputs(db, sheets, resolved), blocks, bookStart,
    bookings: evidenceOf(db, diffs, req.decisions, blocks), decisions: req.portfolioDecisions ?? {},
  });
  return {
    positions: plans.map(({ id, name, opening, openingMove, quantities, prices, problem }) => ({
      id, name, opening, openingMove, quantities, prices, problem,
    })),
    trades: plans.reduce((n, plan) => n + plan.trades.length, 0),
    prices: plans.reduce((n, plan) => n + plan.priceWrites.length, 0),
  };
}

