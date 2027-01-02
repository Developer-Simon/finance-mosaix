import { lotsOn, priceAt, valueOf } from '../portfolio/calc.ts';
import { type Trade, type TradeInput, UNITS_PER_SHARE } from '../portfolio/types.ts';
import { depotKey, securityKey } from './assign.ts';
import type { PortfolioDraft } from './draft.ts';
import type { EntryContext, PlannedHoldings } from './planTypes.ts';
import type { DocumentFile, HoldingPosition, HoldingsDoc, SecurityRef } from './types.ts';

/** Monat eines ISO-Datums, etwa 2020-03. */
const monthOf = (date: string): string => date.slice(0, 7);

/** Eine Einheit der letzten gedruckten Stelle, in Stück-Einheiten. */
const unitOf = (digits: number): number => UNITS_PER_SHARE / 10 ** digits;

/**
 * Abstand gilt als gleich: unter einer Einheit der letzten gedruckten Stelle. Fehlt die Position (Sollwert 0),
 * zählt jede Abweichung ungleich 0.
 */
const closeEnough = (gap: number, position: HoldingPosition | null): boolean =>
  position === null ? gap === 0 : Math.abs(gap) < unitOf(position.digits);

/**
 * Je Depot und Stichtag zählt nur ein Auszug: Scope 'all' vor 'isin', sonst die kleinste sha256.
 * Zwei gleiche Auszüge fallen damit ebenfalls auf einen.
 */
const pickPerDay = (files: readonly DocumentFile[]): HoldingsDoc[] => {
  const rank = (document: HoldingsDoc): number => (document.scope === 'all' ? 0 : 1);
  const chosen = new Map<string, { sha256: string; document: HoldingsDoc }>();
  for (const { sha256, document } of files) {
    if (document.form !== 'holdings') continue;
    const day = `${depotKey(document.depot)}|${document.date}`;
    const current = chosen.get(day);
    const better = current === undefined
      || rank(document) < rank(current.document)
      || (rank(document) === rank(current.document) && sha256 < current.sha256);
    if (better) chosen.set(day, { sha256, document });
  }
  return [...chosen.values()].map((entry) => entry.document);
};

/** Ein Wertpapier im Auszug oder ein Wertpapier, das im Depot liegt und im Auszug fehlt. */
interface Target { securityId: number; ref: SecurityRef; position: HoldingPosition | null }

/**
 * Gleicht die Depotauszüge mit dem Bestand ab. Läuft nach allen Vorgängen, in der Reihenfolge der Stichtage.
 * Übernommene Kurse und Stückzahlen gehen direkt in den Entwurf, damit der nächste Auszug sie sieht.
 */
export function planHoldings(files: readonly DocumentFile[], ctx: EntryContext): PlannedHoldings[] {
  const { draft, decisions } = ctx;
  const documents = pickPerDay(files)
    .sort((a, b) => a.date.localeCompare(b.date) || depotKey(a.depot).localeCompare(depotKey(b.depot)));

  // Gelassene Abweichungen je Depot und Wertpapier. Ohne Entscheidung gilt eine Abweichung ebenfalls als gelassen.
  const left = new Map<string, number | null>(
    draft.memory.marks.map((mark) => [`${mark.depotId}|${mark.securityId}`, mark.difference]),
  );

  const planned: PlannedHoldings[] = [];
  for (const document of documents) {
    const dk = depotKey(document.depot);
    const depotId = ctx.depotId(document.depot);
    const prices: PlannedHoldings['prices'] = [];
    let equalPrices = 0;
    for (const position of document.positions) {
      const securityId = ctx.securityId(position.security);
      const sk = securityKey(position.security);
      // Kurs im Monat seines Kursdatums, nicht im Monat des Auszugs.
      const month = monthOf(position.priceDate);
      const key = `price|${dk}|${document.date}|${sk}`;
      const current = draft.prices(securityId).find((price) => price.month === month);
      const appMicro = current?.value?.micro ?? null;

      // Gleicher Kurs oder gleicher Positionswert auf den Cent: nichts zu tun. Der gedruckte Wert kann durch Rundung
      // von Stück mal Kurs abweichen.
      if (appMicro !== null && (appMicro === position.priceMicro || valueOf(position.quantity, appMicro) === position.valueCents)) {
        equalPrices++;
        continue;
      }

      let state: 'new' | 'conflict' | null;
      if (current?.value === null || current === undefined || current.source === 'online') state = 'new';
      else if (current.source === 'statement') state = (current.date ?? '') <= position.priceDate ? 'new' : null;
      else state = 'conflict';   // manual oder excel mit anderem Wert
      if (state === null) continue;

      // Neu oder online: wird übernommen. Abweichung: die Entscheidung des Nutzers.
      const choice: 'take' | 'keep' | null = state === 'new' ? 'take' : (decisions.prices?.[key] ?? null);
      if (choice === 'take') {
        draft.setPrice(securityId, { month, micro: position.priceMicro, date: position.priceDate, provider: document.depot.broker });
      }
      prices.push({ key, securityKey: sk, month, micro: position.priceMicro, appMicro, state, choice });
    }

    // Ohne Depotnummer gibt es kein Depot für die Stückzahlen; der Kursteil läuft trotzdem.
    const quantities = depotId === null ? [] : quantitiesOf(document, dk, depotId, ctx, left);

    planned.push({
      key: `holdings|${dk}|${document.date}`, broker: document.depot.broker, depotId,
      date: document.date, omitted: document.omitted, prices, equalPrices, quantities,
    });
  }
  return planned;
}

/**
 * Stückzahlen eines Auszugs: je Wertpapier des Auszugs, und bei Scope 'all' oder mit ISIN auch je Wertpapier mit
 * Bestand im Depot, das im Auszug fehlt (Sollwert null).
 */
function quantitiesOf(
  document: HoldingsDoc,
  dk: string,
  depotId: number,
  ctx: EntryContext,
  left: Map<string, number | null>,
): PlannedHoldings['quantities'] {
  const { draft, decisions } = ctx;
  const targets: Target[] = document.positions.map((position) => ({
    securityId: ctx.securityId(position.security), ref: position.security, position,
  }));
  const listed = new Set(targets.map((target) => target.securityId));
  for (const securityId of draft.securityIds()) {
    if (listed.has(securityId)) continue;
    const ref = draft.securityRef(securityId);
    if (document.scope === 'isin' && !ref.isin) continue;
    targets.push({ securityId, ref, position: null });
  }

  const rows: PlannedHoldings['quantities'] = [];
  for (const { securityId, ref, position } of targets) {
    const trades = draft.trades(securityId);
    const date = document.date;
    const { app, loose } = stockOn(trades, date, depotId);
    if (position === null && app === 0) continue;

    const statement = position?.quantity ?? 0;
    const diff = statement - app;
    const memoryKey = `${depotId}|${securityId}`;

    // Gleich auf die letzte gedruckte Stelle: nichts zu tun, ein gemerkter Abstand erlischt.
    if (closeEnough(diff, position)) {
      if (left.get(memoryKey)) {
        draft.mark(depotId, securityId, null);
        left.set(memoryKey, null);
      }
      continue;
    }
    // Dieselbe Abweichung ist schon gemerkt: keine Zeile.
    if (left.get(memoryKey) === diff) continue;

    const sk = securityKey(ref);
    const key = `quantity|${dk}|${date}|${sk}`;
    const explained = loose !== 0 && closeEnough(diff - loose, position);
    const options: ('add' | 'leave' | 'assign')[] = explained ? ['add', 'leave', 'assign'] : ['add', 'leave'];
    const inDepot = trades.some((t) => t.depotId === depotId && t.date <= date);
    const addAs: 'open' | 'buy' | 'sell' = inDepot ? (diff > 0 ? 'buy' : 'sell') : 'open';
    // Ein Kauf oder Verkauf braucht einen Betrag, ein Anfangsbestand nicht.
    const noPrice = addAs !== 'open' && priceFor(draft, securityId, date, position) === null;
    const requested = decisions.quantities?.[key];
    const choice = requested !== undefined && options.includes(requested) && !(requested === 'add' && noPrice) ? requested : null;

    rows.push({ key, securityKey: sk, statement, app, loose, options, addAs, noPrice, choice });

    if (choice === 'add') {
      draft.add(addTrade(draft, securityId, depotId, date, addAs, Math.abs(diff), position));
    } else if (choice === 'assign') {
      assignLoose(draft, trades, depotId, date);
    }
    if (choice === 'leave') draft.mark(depotId, securityId, diff);
    // Ohne Entscheidung oder mit „gelassen“ gilt die Abweichung als gemerkt.
    if (choice === null || choice === 'leave') left.set(memoryKey, diff);
  }
  return rows;
}

/** Bestand am Ende des Stichtags: dieses Depot und ohne Depot. */
function stockOn(trades: readonly Trade[], date: string, depotId: number): { app: number; loose: number } {
  const lots = lotsOn(trades, date);
  return {
    app: lots.filter((lot) => lot.depotId === depotId).reduce((sum, lot) => sum + lot.quantity, 0),
    loose: lots.filter((lot) => lot.depotId === null).reduce((sum, lot) => sum + lot.quantity, 0),
  };
}

/** Kurs für eine Abweichung: der des Auszugs, sonst der des Monats im Entwurf. */
function priceFor(draft: PortfolioDraft, securityId: number, date: string, position: HoldingPosition | null): number | null {
  return position?.priceMicro ?? priceAt(draft.trades(securityId), draft.prices(securityId), monthOf(date))?.micro ?? null;
}

/** Der geschätzte Vorgang, der eine Abweichung ausgleicht: am Stichtag, aus dem Auszug. */
function addTrade(
  draft: PortfolioDraft, securityId: number, depotId: number, date: string,
  kind: 'open' | 'buy' | 'sell', quantity: number, position: HoldingPosition | null,
): TradeInput {
  if (kind === 'open') {
    return {
      securityId, depotId, kind, date, quantity, amountCents: position?.costCents ?? null, feeCents: 0, priceMicro: null,
      split: null, source: 'statement', estimated: true, transactionId: null,
    };
  }
  // Stück mal Kurs. Ohne Kurs ist die Wahl gesperrt und kommt hier nicht an.
  const priceMicro = priceFor(draft, securityId, date, position);
  return {
    securityId, depotId, kind, date, quantity, amountCents: priceMicro === null ? null : valueOf(quantity, priceMicro),
    feeCents: 0, priceMicro, split: null, source: 'statement', estimated: true, transactionId: null,
  };
}

/** Anfangsbestände, Käufe, Verkäufe und Dividenden ohne Depot bis zum Stichtag bekommen dieses Depot. */
function assignLoose(draft: PortfolioDraft, trades: readonly Trade[], depotId: number, date: string): void {
  for (const trade of trades) {
    if (trade.depotId !== null || trade.date > date) continue;
    if (trade.kind !== 'open' && trade.kind !== 'buy' && trade.kind !== 'sell' && trade.kind !== 'dividend') continue;
    const { id: _id, ...input } = trade;
    draft.put(trade.id, { ...input, depotId });
  }
}
