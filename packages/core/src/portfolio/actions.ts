import type { Db } from '../db/database';
import { BookingLinkedError, InvalidAmountError, InvalidTradeError, NotFoundError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import { AmountParseError, parseDecimalInput } from '../money';
import { unitPrice } from './calc';
import { getSecurity, getTrade, listDepots, nextPortfolioId } from './store';
import type { PortfolioOp, PriceValue, Trade, TradeInput, TradeKind } from './types';

/** Felder, die ein Vorgang von Hand trägt. depot: vorhandenes Depot, neues Depot oder keins. toDepot: Zieldepot eines Übertrags (vorhanden oder neu), null = fremdes Depot. */
export interface TradeFields {
  depot: { id: number } | { create: { name: string } } | null;
  toDepot?: TradeFields['depot'];
  date: string; quantity: number; amountCents: number | null; feeCents: number; priceMicro: number | null;
  split: { new: number; old: number } | null;
}
export interface TradeEntry extends TradeFields {
  kind: TradeKind;
  security: { id: number } | { create: { name: string; isin: string | null; symbol: string | null } };
}

/** Jede Funktion ist genau ein Undo-Schritt. Fehlerhafte Eingaben werfen, bevor etwas geschrieben wird. */

const assertNotFuture = (date: string, today: string): void => {
  if (date > today) throw new InvalidTradeError('The date is in the future.');
};

/** Zieldepot eines Übertrags. Ohne Angabe bleibt das bisherige; bei allen anderen Arten gibt es keins. */
function targetOf(db: Db, kind: TradeKind, toDepot: TradeFields['toDepot'], previous: number | null, ops: PortfolioOp[]): Pick<TradeInput, 'toDepotId'> {
  if (kind !== 'transfer') return {};
  return { toDepotId: toDepot === undefined ? previous : depotOf(db, toDepot, ops) };
}

/** Gibt die Depot-Id zurück. Ein neues Depot wird als Operation vorgemerkt. */
function depotOf(db: Db, depot: TradeFields['depot'], ops: PortfolioOp[]): number | null {
  if (depot === null) return null;
  if ('id' in depot) return depot.id;
  const depotId = nextPortfolioId(db, 'depots');
  ops.push({ type: 'saveDepot', depotId, name: depot.create.name, bankAccountId: null });
  return depotId;
}

/** Legt einen Vorgang mit neuem oder vorhandenem Wertpapier und Depot an. Alles ist ein Undo-Schritt. */
export function createTrade(db: Db, history: LedgerHistory, entry: TradeEntry, today: string): { id: number; securityId: number } {
  assertNotFuture(entry.date, today);
  const ops: PortfolioOp[] = [];
  const depotId = depotOf(db, entry.depot, ops);
  let securityId: number;
  if ('id' in entry.security) {
    securityId = entry.security.id;
  } else {
    securityId = nextPortfolioId(db, 'securities');
    const { name, isin, symbol } = entry.security.create;
    ops.push({ type: 'saveSecurity', securityId, name, isin, symbol, excelCode: null });
  }
  const id = nextPortfolioId(db, 'trades');
  const trade: TradeInput = {
    securityId, depotId, kind: entry.kind, date: entry.date, quantity: entry.quantity, amountCents: entry.amountCents,
    feeCents: entry.feeCents, priceMicro: entry.priceMicro, split: entry.split, source: 'manual', estimated: false, transactionId: null,
    ...targetOf(db, entry.kind, entry.toDepot, null, ops),
  };
  ops.push({ type: 'saveTrade', tradeId: id, trade });
  history.apply(ops);
  return { id, securityId };
}

/** Behält Wertpapier, Art, Quelle und Verknüpfung; der Vorgang gilt danach nicht mehr als geschätzt. */
export function updateTrade(db: Db, history: LedgerHistory, tradeId: number, fields: TradeFields, today: string): void {
  assertNotFuture(fields.date, today);
  const existing = getTrade(db, tradeId);
  const ops: PortfolioOp[] = [];
  const depotId = depotOf(db, fields.depot, ops);
  const trade: TradeInput = {
    securityId: existing.securityId, depotId, kind: existing.kind, date: fields.date, quantity: fields.quantity,
    amountCents: fields.amountCents, feeCents: fields.feeCents, priceMicro: fields.priceMicro, split: fields.split,
    source: existing.source, estimated: false,
    ...targetOf(db, existing.kind, fields.toDepot, existing.toDepotId ?? null, ops),
    // Eine kostenlose Gutschrift hat keine Zahlung; die Verknüpfung entfällt.
    transactionId: existing.kind === 'buy' && fields.amountCents === 0 ? null : existing.transactionId,
  };
  ops.push({ type: 'saveTrade', tradeId, trade });
  history.apply(ops);
}

/** Entfernt einen Vorgang. Deckt er einen späteren Verkauf nicht mehr, wirft OversoldError und nichts ändert sich. */
export function removeTrade(db: Db, history: LedgerHistory, tradeId: number): void {
  getTrade(db, tradeId);
  history.apply([{ type: 'deleteTrade', tradeId }]);
}

/**
 * Verknüpft einen Vorgang mit einer Buchung. Anfangsbestände und Splits bekommen keine Buchung; mehrere Vorgänge dürfen dieselbe teilen.
 * `align` gleicht den Vorgang an die Buchung an: Betrag und Datum der Buchung, die Stückzahl bleibt, er gilt nicht mehr als geschätzt.
 */
export function setTradeLink(db: Db, history: LedgerHistory, tradeId: number, transactionId: number | null, align = false): void {
  const trade = getTrade(db, tradeId);
  if (transactionId !== null) {
    if (trade.kind === 'open' || trade.kind === 'split' || trade.kind === 'transfer') {
      throw new InvalidTradeError('An opening, a split or a transfer cannot be linked to a booking.');
    }
    if (db.prepare('SELECT 1 FROM deposit_links WHERE transaction_id = ?').get(transactionId)) throw new BookingLinkedError();
  }
  if (align && transactionId !== null) {
    history.apply([{ type: 'saveTrade', tradeId, trade: alignedTo(db, trade, transactionId) }]);
    return;
  }
  history.apply([{ type: 'linkTrade', tradeId, transactionId }]);
}

/** Der Vorgang mit Betrag, Datum und Preis je Stück aus der Buchung. Ein Kauf braucht eine Ausgabe, sonst eine Einnahme. */
function alignedTo(db: Db, trade: Trade, transactionId: number): TradeInput {
  const booking = db.prepare(
    `SELECT t.date AS date, COALESCE(SUM(l.amount_cents), 0) AS cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id WHERE t.id = ? GROUP BY t.id`,
  ).get(transactionId) as { date: string; cents: number } | undefined;
  if (!booking) throw new NotFoundError('The booking was not found.');
  const cents = trade.kind === 'buy' ? -booking.cents : booking.cents;
  if (cents <= 0) throw new InvalidTradeError('The booking does not fit the direction of the trade.');
  return {
    ...trade, date: booking.date, amountCents: cents, estimated: false, transactionId,
    priceMicro: trade.kind === 'dividend' ? trade.priceMicro : unitPrice(cents, trade.quantity),
  };
}

/** Trägt das Invest mehrerer Anfangsbestände desselben Wertpapiers in einem Schritt ein. */
export function fillInvest(db: Db, history: LedgerHistory, securityId: number, amounts: { tradeId: number; amountCents: number }[]): void {
  getSecurity(db, securityId);
  const ops = amounts.map(({ tradeId, amountCents }): PortfolioOp => {
    const trade = getTrade(db, tradeId);
    if (trade.securityId !== securityId || trade.kind !== 'open') throw new InvalidTradeError('Only openings of this security can be filled.');
    return { type: 'saveTrade', tradeId, trade: { ...trade, amountCents } };
  });
  history.apply(ops);
}

/**
 * Setzt den Kurs eines Monats. Die Eingabe kann ein Ausdruck sein; leer nimmt den Kurs weg, der Excel-Wert bleibt.
 * Gleicher Wert oder gleicher Ausdruck wie gespeichert, bzw. leer ohne Kurs, erzeugt keinen Schritt.
 */
export function enterPrice(db: Db, history: LedgerHistory, securityId: number, month: string, input: string, today: string): void {
  if (month > today.slice(0, 7)) throw new InvalidTradeError('The month is in the future.');
  getSecurity(db, securityId);
  const text = input.trim();
  let value: PriceValue | null = null;
  if (text !== '') {
    try {
      const parsed = parseDecimalInput(text, 6);
      value = { micro: parsed.value, expression: parsed.expression };
    } catch (err) {
      if (err instanceof AmountParseError) throw new InvalidAmountError(err.message);
      throw err;
    }
  }
  const stored = db.prepare('SELECT price_micro, expression FROM security_prices WHERE security_id = ? AND month = ?')
    .get(securityId, month) as { price_micro: number | null; expression: string | null } | undefined;
  const unchanged = value === null
    ? (stored?.price_micro ?? null) === null
    : stored?.price_micro === value.micro && stored.expression === value.expression;
  if (unchanged) return;
  history.apply([{ type: 'setPrice', securityId, month, value, date: null, source: 'manual', provider: null }]);
}

/** Ändert Name, ISIN und Kürzel. Die Excel-Kennung bleibt. */
export function updateSecurity(db: Db, history: LedgerHistory, securityId: number, input: { name: string; isin: string | null; symbol: string | null }): void {
  const { security } = getSecurity(db, securityId);
  history.apply([{
    type: 'saveSecurity', securityId, name: input.name, isin: input.isin, symbol: input.symbol, excelCode: security.excelCode,
  }]);
}

/** Entfernt ein Wertpapier samt seiner Vorgänge und Kurse. */
export function removeSecurity(db: Db, history: LedgerHistory, securityId: number): void {
  getSecurity(db, securityId);
  history.apply([{ type: 'deleteSecurity', securityId }]);
}

/** Führt `fromId` in `intoId` zusammen. */
export function mergeSecurities(db: Db, history: LedgerHistory, fromId: number, intoId: number): void {
  getSecurity(db, fromId);
  getSecurity(db, intoId);
  history.apply([{ type: 'mergeSecurity', fromId, intoId }]);
}

/** Legt ein leeres Depot an. */
export function createDepot(db: Db, history: LedgerHistory, input: { name: string; bankAccountId: number | null }): number {
  const depotId = nextPortfolioId(db, 'depots');
  history.apply([{ type: 'saveDepot', depotId, name: input.name, bankAccountId: input.bankAccountId }]);
  return depotId;
}

/** Ändert Name, Verrechnungskonto oder Archivstand; was fehlt, bleibt. */
export function updateDepot(
  db: Db, history: LedgerHistory, depotId: number, patch: { name?: string; bankAccountId?: number | null; archived?: boolean },
): void {
  const depot = listDepots(db).find((d) => d.id === depotId);
  if (!depot) throw new NotFoundError('The depot was not found.');
  const { name, bankAccountId, archived } = { ...depot, ...patch };
  history.apply([{ type: 'saveDepot', depotId, name, bankAccountId, archived }]);
}

/** Entfernt ein Depot, das keine Vorgänge mehr hat. */
export function removeDepot(db: Db, history: LedgerHistory, depotId: number): void {
  history.apply([{ type: 'deleteDepot', depotId }]);
}
