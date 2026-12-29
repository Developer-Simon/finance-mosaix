import type { Db } from '../db/database';
import { DuplicateNameError, NotFoundError, UnresolvedConflictsError } from '../errors';
import { normalizeName } from '../ledger/accounts';
import { findSecurity, getSecurity, listDepots, listSecurities, nextPortfolioId } from '../portfolio/store';
import type { PortfolioOp, SecurityData } from '../portfolio/types';
import { keyOf } from './balanceReconcile';
import { planImport } from './commit';
import type { CommitRequest } from './commit';
import { positionKey } from './portfolioBlock';
import { actionOf, reconcilePortfolio, shiftMonth } from './portfolioReconcile';
import type { BookingRef, EvidenceBooking, PortfolioAction, PositionInput, PositionPlan } from './portfolioReconcile';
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

/** Längste Name eines Wertpapiers; der Store weist längere Namen ab. */
const NAME_MAX = 60;

/** Excel-Name für Suche, Alias und Vorschlag: getrimmt, höchstens 60 Zeichen. */
const fitName = (name: string): string => name.trim().slice(0, NAME_MAX).trim();

/** Name mit Kennung „Name (Kennung)“ in höchstens 60 Zeichen; die Kennung bleibt erhalten, solange sie passt. */
const fitWithCode = (name: string, code: string): string => {
  const full = `${name.trim()} (${code.trim()})`;
  if (full.length <= NAME_MAX) return full;
  const suffix = ` (${code.trim()})`;
  if (suffix.length >= NAME_MAX - 1) return full.slice(0, NAME_MAX).trim();
  return `${name.trim().slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
};

/** Summe der Teilzeilen einer Excel-Zeile. */
const excelCentsOf = (row: { lines: { cents: number }[] }): number => row.lines.reduce((sum, line) => sum + line.cents, 0);

/**
 * Schlägt je Excel-Position ein Ziel vor. Ein wiedergefundenes Wertpapier gehört im Blatt nur einer Zeile:
 * zuerst zählen Alias-Treffer, dann Namenstreffer; die übrige Zeile wird als neu mit Kennung vorgeschlagen.
 * Teilen sich zwei Zeilen eines Blatts den Namen, bekommt die spätere die Kennung im Namen.
 */
export function proposePositions(db: Db, sheets: ParsedSheet[]): PositionProposal[] {
  const proposals = new Map<string, PositionProposal>();
  for (const sheet of sheets) {
    const entries = sheet.portfolio ?? [];
    const namesIn = new Map<string, number>();
    for (const entry of entries) namesIn.set(keyOf(fitName(entry.name)), (namesIn.get(keyOf(fitName(entry.name))) ?? 0) + 1);
    // Schon vorgeschlagene Zeilen dieses Blatts belegen ihr Wertpapier vorab; neue Zeilen je Schlüssel nur einmal.
    const claimed = new Map<number, string>();   // securityId → Schlüssel der Zeile
    const fresh: ParsedPosition[] = [];
    for (const entry of entries) {
      const key = positionKey(entry.name, entry.code);
      const known = proposals.get(key);
      if (known) {
        if (!known.sheets.includes(sheet.name)) known.sheets.push(sheet.name);
        if ('securityId' in known.target) claimed.set(known.target.securityId, key);
        continue;
      }
      if (!fresh.some((f) => positionKey(f.name, f.code) === key)) fresh.push(entry);
    }
    const hits = fresh.map((entry) => findSecurity(db, { name: fitName(entry.name), code: entry.code }));
    // Erst Alias-Treffer: die Zeile, deren Alias passt, behält das Wertpapier.
    fresh.forEach((entry, i) => {
      const hit = hits[i];
      if (hit && keyOf(hit.name) !== keyOf(fitName(entry.name)) && !claimed.has(hit.id)) claimed.set(hit.id, positionKey(entry.name, entry.code));
    });
    // Dann Namenstreffer, je Wertpapier nur eine Zeile.
    const accepted = fresh.map((entry, i) => {
      const hit = hits[i];
      if (!hit) return null;
      const key = positionKey(entry.name, entry.code);
      if ((claimed.get(hit.id) ?? key) !== key) return null;
      claimed.set(hit.id, key);
      return hit;
    });
    const firstOf = new Set<string>();
    fresh.forEach((entry, i) => {
      const key = positionKey(entry.name, entry.code);
      const nameKey = keyOf(fitName(entry.name));
      const shared = (namesIn.get(nameKey) ?? 0) > 1 && firstOf.has(nameKey) && entry.code !== null;
      firstOf.add(nameKey);
      const hit = accepted[i];
      // Ein Treffer, den eine andere Zeile hat, wird eine Neuanlage mit Kennung im Namen.
      const lost = hits[i] !== null && hit === null;
      const name = (shared || lost) && entry.code !== null ? fitWithCode(entry.name, entry.code) : fitName(entry.name);
      const proposal: PositionProposal = hit
        ? {
          key, name, code: entry.code, sheets: [sheet.name],
          target: { securityId: hit.id }, source: keyOf(hit.name) === keyOf(fitName(entry.name)) ? 'name' : 'saved',
        }
        : { key, name, code: entry.code, sheets: [sheet.name], target: { create: { name, depot: null } }, source: 'new' };
      proposals.set(key, proposal);
    });
  }
  return [...proposals.values()];
}

/** Eine aufgelöste Excel-Zeile: Ziel, Name und Kennung aus der Datei, Depot-Wahl. identity: `id:<Id>` oder `new:<Name>`. */
export interface Resolved {
  key: string; identity: string; name: string; sheets: string[]; securityId: number | null; depot: DepotChoice;
  excelName: string; code: string | null;
}

/** Erste Excel-Zeile mit diesem Schlüssel; die Schlüssel stammen aus proposePositions und sind daher in den Blättern. */
const entryOf = (sheets: ParsedSheet[], key: string): ParsedPosition =>
  sheets.flatMap((sheet) => sheet.portfolio ?? []).find((entry) => positionKey(entry.name, entry.code) === key)!;

/** Wendet die gewählten Ziele an (sonst Vorschlag) und prüft sie. Übersprungene Zeilen fallen weg. */
function resolvePositions(db: Db, sheets: ParsedSheet[], requested: Record<string, PositionTarget>): Resolved[] {
  const resolved: Resolved[] = [];
  for (const proposal of proposePositions(db, sheets)) {
    const target = requested[proposal.key] ?? proposal.target;
    if ('skip' in target) continue;
    const excelName = fitName(entryOf(sheets, proposal.key).name);
    if ('securityId' in target) {
      const security = getSecurity(db, target.securityId).security;
      resolved.push({
        key: proposal.key, identity: `id:${security.id}`, name: security.name, sheets: proposal.sheets, securityId: security.id, depot: null,
        excelName, code: proposal.code,
      });
      continue;
    }
    const name = normalizeName(target.create.name);
    if (db.prepare('SELECT 1 FROM securities WHERE name = ?').get(name)) {
      throw new DuplicateNameError('A security with this name already exists.', 'security');
    }
    const { depot } = target.create;
    if (typeof depot === 'number' && !listDepots(db).some((d) => d.id === depot)) {
      throw new NotFoundError('The depot was not found.');
    }
    if (typeof depot === 'string') {
      const depotName = normalizeName(depot.slice('new:'.length));
      if (listDepots(db).some((d) => keyOf(d.name) === keyOf(depotName))) {
        throw new DuplicateNameError('A depot with this name already exists.', 'depot');
      }
    }
    resolved.push({
      key: proposal.key, identity: `new:${keyOf(name)}`, name, sheets: proposal.sheets, securityId: null, depot, excelName, code: proposal.code,
    });
  }
  // Zwei Zeilen desselben Blatts dürfen nicht dasselbe Wertpapier meinen. Ein Wechsel des Namens über mehrere Blätter ist erlaubt.
  for (const [index, a] of resolved.entries()) {
    for (const b of resolved.slice(index + 1)) {
      if (a.identity === b.identity && a.sheets.some((s) => b.sheets.includes(s))) {
        throw new DuplicateNameError('Two rows of one sheet cannot share a security.', 'security');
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

/**
 * Wertpapiere mit Excel-Herkunft, die keine Zeile der Datei meint (weder als Ziel noch als Vorschlag, auch nicht übersprungen
 * oder umgeleitet). Sie stehen im Blatt nicht mehr; ihr Abgleich ohne Zeilen schlägt den Verkauf vor. Nur mit Depot-Block.
 */
function missingInputs(db: Db, sheets: ParsedSheet[], meant: Set<number>): PositionInput[] {
  if (!sheets.some((sheet) => sheet.portfolio !== null)) return [];
  return listSecurities(db)
    .filter((data) => !meant.has(data.security.id) && (data.trades.some((t) => t.source === 'excel') || data.prices.some((x) => x.excel !== null)))
    .map((data) => ({ id: `id:${data.security.id}`, name: data.security.name, data, depotId: depotOf(data), entries: new Map<string, ParsedPosition>() }));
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

/** Ergebnis des Depot-Abgleichs: je Wertpapier ein Plan, dazu die aufgelösten Zeilen und die Entscheidungen. */
export interface PortfolioPlan { plans: PositionPlan[]; members: Resolved[]; decisions: Record<string, PortfolioAction> }

/** Rechnet den Depot-Abgleich ohne Schreiben. Liest nur den Stand vor dem Import. */
export function planPortfolio(db: Db, req: Omit<CommitRequest, 'data' | 'fileName'>): PortfolioPlan {
  const sheets = chosenSheets(req);
  const requested = req.positions ?? {};
  const members = resolvePositions(db, sheets, requested);
  // Alle Wertpapiere, die eine Zeile meint: Ziel, Vorschlag oder gewünschtes Ziel, auch wenn die Zeile übersprungen wird.
  const meant = new Set<number>([
    ...proposePositions(db, sheets).flatMap((p) => ('securityId' in p.target ? [p.target.securityId] : [])),
    ...Object.values(requested).flatMap((t) => ('securityId' in t ? [t.securityId] : [])),
  ]);
  const blocks = [...new Set(sheets.filter((s) => s.portfolio !== null).map((s) => s.month!))].sort();
  const bookStart = (db.prepare('SELECT MIN(substr(date, 1, 7)) AS month FROM trades').get() as { month: string | null }).month;
  const seen = (db.prepare("SELECT DISTINCT month FROM security_excel_marks WHERE kind = 'seen' ORDER BY month").all() as { month: string }[]).map((r) => r.month);
  const { diffs } = planImport(db, req);
  const decisions = req.portfolioDecisions ?? {};
  const raw = reconcilePortfolio({
    positions: [...positionInputs(db, sheets, members), ...missingInputs(db, sheets, meant)], blocks, bookStart, seen,
    bookings: evidenceOf(db, diffs, req.decisions, blocks), decisions,
  });
  // Bestätigt die Excel-Zeile einen gespeicherten Kurs mit gleichem Wert, bleibt der Kurs; nur der Excel-Wert wird gemerkt.
  const plans = raw.map((plan) => {
    if (!plan.id.startsWith('id:')) return plan;
    const securityId = Number(plan.id.slice('id:'.length));
    const priceWrites = plan.priceWrites.map((write) => {
      const stored = getSecurity(db, securityId).prices.find((x) => x.month === write.month);
      return write.value !== null && stored?.value?.micro === write.value ? { ...write, value: null } : write;
    });
    return { ...plan, priceWrites };
  });
  return { plans, members, decisions };
}

/** Vorschau des Depots: Zeilen je Wertpapier, Anzahl der Vorgänge und Kurse, die ein Import schreiben würde. */
export function previewPortfolio(db: Db, req: Omit<CommitRequest, 'data' | 'fileName'>): PortfolioReview {
  const { plans } = planPortfolio(db, req);
  return {
    positions: plans.map(({ id, name, opening, openingMove, quantities, prices, problem }) => ({
      id, name, opening, openingMove, quantities, prices, problem,
    })),
    trades: plans.reduce((n, plan) => n + plan.trades.length, 0),
    prices: plans.reduce((n, plan) => n + plan.priceWrites.filter((w) => w.value !== null).length, 0),
  };
}

/** Prüft vor der Sicherung, dass jede offene Zeile entschieden ist und kein Vorgang zwei Vorgängen gehört. */
export function assertPortfolioReady({ plans, decisions }: PortfolioPlan): void {
  const fail = (): never => {
    throw new UnresolvedConflictsError('A portfolio row has no valid decision.');
  };
  const bookings = new Set<BookingRef>();
  for (const plan of plans) {
    const move = plan.openingMove;
    if (move !== null && decisions[move.key] !== 'reset' && decisions[move.key] !== 'keep') fail();
    if (plan.problem !== null) fail();
    for (const row of [...plan.quantities, ...plan.prices]) {
      if (actionOf(row, decisions) === null) fail();
    }
    for (const trade of plan.trades) {
      if (trade.booking === null) continue;
      if (bookings.has(trade.booking)) fail();
      bookings.add(trade.booking);
    }
  }
}

/**
 * Depot-Operationen eines Imports, in dieser Reihenfolge: neue Depots, neue Wertpapiere, Aliase, Entfernen der alten
 * Eröffnungen, Vorgänge, Verweise auf neue Buchungen, Kurse, Marken. creates: DiffRow.key → Index unter den Creates.
 */
export function portfolioOpsOf(db: Db, portfolio: PortfolioPlan, creates: ReadonlyMap<string, number>): { ops: PortfolioOp[]; trades: number; prices: number } {
  const { plans, members, decisions } = portfolio;
  // Ohne Zeile der Datei (fehlendes Wertpapier) gibt es keinen Member: kein neues Depot, kein Alias.
  const first = (identity: string): Resolved | undefined => members.find((m) => m.identity === identity);
  const stored = (securityId: number, month: string) => getSecurity(db, securityId).prices.find((x) => x.month === month);

  // Ids: neue Wertpapiere nur mit Vorgängen, neue Depots nur, wenn ein Vorgang sie braucht.
  const securityIds = new Map<string, number>();
  let nextSecurity = nextPortfolioId(db, 'securities');
  for (const plan of plans) {
    if (plan.id.startsWith('id:')) securityIds.set(plan.id, Number(plan.id.slice('id:'.length)));
    else if (plan.trades.length > 0) securityIds.set(plan.id, nextSecurity++);
  }
  const depotOps: PortfolioOp[] = [];
  const depotOfPlan = new Map<string, number>();
  const depotIds = new Map<string, number>();
  let nextDepot = nextPortfolioId(db, 'depots');
  for (const plan of plans) {
    const member = first(plan.id);
    if (!securityIds.has(plan.id) || member === undefined || member.securityId !== null || typeof member.depot !== 'string') continue;
    if (!plan.trades.some((t) => t.kind !== 'sell')) continue;
    const name = normalizeName(member.depot.slice('new:'.length));
    if (!depotIds.has(keyOf(name))) {
      depotIds.set(keyOf(name), nextDepot);
      depotOps.push({ type: 'saveDepot', depotId: nextDepot, name, bankAccountId: null });
      nextDepot++;
    }
    depotOfPlan.set(plan.id, depotIds.get(keyOf(name))!);
  }

  const securityOps: PortfolioOp[] = [];
  for (const plan of plans) {
    if (!securityIds.has(plan.id) || !plan.id.startsWith('new:')) continue;
    securityOps.push({ type: 'saveSecurity', securityId: securityIds.get(plan.id)!, name: plan.name, isin: null, symbol: first(plan.id)?.code ?? null, excelCode: first(plan.id)?.code ?? null });
  }
  // Ein Alias, wo der Excel-Name das Wertpapier nach dem Import nicht mehr fände.
  const aliasOps: PortfolioOp[] = [];
  for (const member of members) {
    const securityId = securityIds.get(member.identity);
    if (securityId === undefined) continue;
    const found = member.securityId !== null
      ? findSecurity(db, { name: member.excelName, code: member.code })?.id === member.securityId
      : normalizeName(member.excelName) === member.name;
    if (!found) aliasOps.push({ type: 'setSecurityAlias', securityId, name: member.excelName, code: member.code });
  }

  const removeOps: PortfolioOp[] = [];
  const tradeOps: PortfolioOp[] = [];
  const linkOps: PortfolioOp[] = [];
  const firstTrade = new Map<string, number>();
  let nextTrade = nextPortfolioId(db, 'trades');
  for (const plan of plans) {
    const securityId = securityIds.get(plan.id);
    if (securityId === undefined) continue;
    for (const tradeId of plan.removeTradeIds) removeOps.push({ type: 'deleteTrade', tradeId });
    const depotId = depotOfPlan.get(plan.id);
    firstTrade.set(plan.id, nextTrade);
    for (const { booking, ...trade } of plan.trades) {
      const tradeId = nextTrade++;
      // Ein neues Depot gilt für alle Käufe und die Eröffnung, Verkäufe bleiben ohne Depot.
      const depot = depotId !== undefined && trade.kind !== 'sell' && trade.depotId === null ? depotId : trade.depotId;
      const transactionId = typeof booking === 'number' ? booking : null;
      tradeOps.push({ type: 'saveTrade', tradeId, trade: { ...trade, depotId: depot, securityId, transactionId } });
      if (typeof booking === 'string') {
        const create = creates.get(booking.slice('row:'.length));
        if (create === undefined) throw new NotFoundError('The booking of this import was not found.');
        linkOps.push({ type: 'linkNewTrade', tradeId, create });
      }
    }
  }

  // Marken: eine Marke fällt weg, wenn ihre Zeile in diesem Import ergänzt wird; geblieben wird sie gesetzt.
  const markOps: PortfolioOp[] = [];
  const priceOps: PortfolioOp[] = [];
  let prices = 0;
  for (const plan of plans) {
    const securityId = securityIds.get(plan.id);
    if (securityId === undefined) continue;
    for (const row of plan.quantities) {
      const kind = row.note === 'bridge' || row.note === 'maybe_sold' ? null : row.to === 0 && row.side === 'sell' ? 'sold' : 'quantity';
      const action = actionOf(row, decisions);
      if (kind !== null && action !== null && action !== 'leave') {
        markOps.push({ type: 'setExcelMark', securityId, month: row.month, kind, quantity: null });
      }
    }
    for (const mark of plan.marks) markOps.push({ type: 'setExcelMark', securityId, month: mark.month, kind: mark.kind, quantity: mark.quantity });
    for (const { month, kind, quantity, trade, keep } of plan.bridges) {
      markOps.push({ type: 'setExcelMark', securityId, month, kind, quantity, tradeId: trade === null ? keep : firstTrade.get(plan.id)! + trade });
    }
    for (const write of plan.priceWrites) {
      const excel = { micro: write.excel, expression: null };
      if (write.value !== null) {
        priceOps.push({ type: 'setPrice', securityId, month: write.month, value: { micro: write.value, expression: null }, date: null, source: 'excel', provider: null, excel });
        prices++;
        continue;
      }
      // Ohne neuen Wert bleiben Wert, Datum, Quelle und Anbieter des gespeicherten Kurses.
      const kept = plan.id.startsWith('id:') ? stored(securityId, write.month) : undefined;
      priceOps.push({
        type: 'setPrice', securityId, month: write.month, value: kept?.value ?? null, date: kept?.date ?? null,
        source: kept?.source ?? 'manual', provider: kept?.provider ?? null, excel,
      });
    }
  }
  return {
    ops: [...depotOps, ...securityOps, ...aliasOps, ...removeOps, ...tradeOps, ...linkOps, ...priceOps, ...markOps],
    trades: tradeOps.filter((op) => op.type === 'saveTrade').length,
    prices,
  };
}

