import type { Db } from '../db/database.ts';
import { UnresolvedConflictsError } from '../errors.ts';
import { getSecurity, getTrade, loadDocumentMemory, nextPortfolioId, type DocumentMemory } from '../portfolio/store.ts';
import type { Broker, MonthPrice, PortfolioOp, Trade, TradeInput, TradeOrigin } from '../portfolio/types.ts';
import type { PlannedSecurity } from './planTypes.ts';
import type { DepotRef, SecurityRef } from './types.ts';

/** Vergleichsschlüssel eines Vorgangs. Gleiche Werte ergeben gleichen Schlüssel, auch wenn ein Feld nur fehlt. */
const tradeKey = (t: TradeInput): string => JSON.stringify([
  t.securityId, t.depotId, t.toDepotId ?? null, t.kind, t.date, t.quantity, t.amountCents, t.feeCents, t.priceMicro,
  t.split, t.source, t.estimated, t.transactionId,
]);

const sameOrigin = (a: TradeOrigin, b: { broker: Broker; fingerprint: string; part: number; valueDate: string | null }): boolean =>
  a.broker === b.broker && a.fingerprint === b.fingerprint && a.part === b.part && (a.valueDate ?? null) === (b.valueDate ?? null);

const withoutId = ({ id: _id, ...input }: Trade): TradeInput => input;

/**
 * Arbeitskopie des Depots für einen Import. Alle Änderungen bleiben im Speicher, `ops()` liefert sie als Operationen.
 * Neue Ids beginnen bei nextPortfolioId und zählen im Entwurf weiter.
 */
export class PortfolioDraft {
  readonly memory: DocumentMemory;
  private readonly db: Db;
  private nextDepot: number;
  private nextSecurity: number;
  private nextTrade: number;

  // Neue Depots nach Name, neue Depotnummern nach Broker und Nummer.
  private readonly depotOps: PortfolioOp[] = [];
  private readonly depotByName = new Map<string, number>();
  private readonly numbers = new Map<string, { broker: Broker; number: string; depotId: number }>();
  // Wertpapiere: Anlage und ergänzte ISIN, Aliase, und die Id je Schlüssel des Plans.
  private readonly securityOps: PortfolioOp[] = [];
  private readonly aliasOps: PortfolioOp[] = [];
  private readonly securityIdByKey = new Map<string, number>();
  private readonly createdSecurityNames = new Map<string, number>();
  private readonly createdRefs = new Map<number, SecurityRef>();
  // Vorgänge: neu angelegt, von Hand geändert, entfernt und mit Herkunft.
  private readonly added = new Map<number, TradeInput>();
  private readonly changed = new Map<number, TradeInput>();
  private readonly removed = new Set<number>();
  // Ein Übertrag hat zwei Herkünfte (Ausgang part 0, Eingang part 1), daher je Vorgang eine Liste.
  private readonly origins = new Map<number, TradeOrigin[]>();
  // Kurse je Wertpapier und Monat, Gelassenes je Depot und Wertpapier, übersprungene Dokumente.
  private readonly priceChanges = new Map<number, Map<string, { micro: number; date: string | null; provider: Broker }>>();
  private readonly marks = new Map<string, { depotId: number; securityId: number; difference: number | null }>();
  private readonly skips: DocumentMemory['skipped'] = [];
  private readonly unskips: { broker: Broker; fingerprint: string }[] = [];

  constructor(db: Db) {
    this.db = db;
    this.memory = loadDocumentMemory(db);
    this.nextDepot = nextPortfolioId(db, 'depots');
    this.nextSecurity = nextPortfolioId(db, 'securities');
    this.nextTrade = nextPortfolioId(db, 'trades');
  }

  /** Vorhandenes Depot oder neues Depot. Gleiche neue Namen ergeben ein Depot. */
  depot(choice: { id: number } | { create: { name: string } }): number {
    if ('id' in choice) return choice.id;
    const name = choice.create.name.trim();
    const known = this.depotByName.get(name);
    if (known !== undefined) return known;
    const depotId = this.nextDepot++;
    this.depotByName.set(name, depotId);
    this.depotOps.push({ type: 'saveDepot', depotId, name, bankAccountId: null });
    return depotId;
  }

  /** Vorhandenes oder neues Wertpapier. Bei einem Treffer ohne ISIN wird die ISIN des Dokuments ergänzt. */
  security(planned: PlannedSecurity): number {
    const cached = this.securityIdByKey.get(planned.key);
    if (cached !== undefined) return cached;
    const { ref } = planned;
    let securityId: number;
    if ('id' in planned.target) {
      securityId = planned.target.id;
      const existing = getSecurity(this.db, securityId).security;
      if (ref.isin && !existing.isin) {
        this.securityOps.push({ type: 'saveSecurity', securityId, name: existing.name, isin: ref.isin.toUpperCase(), symbol: existing.symbol, excelCode: existing.excelCode });
      }
      if (existing.name.trim().toLowerCase() !== ref.name.trim().toLowerCase()) {
        this.aliasOps.push({ type: 'setSecurityAlias', securityId, name: ref.name, code: null });
      }
    } else {
      const name = planned.target.create.name;
      const createdId = this.createdSecurityNames.get(name.toLowerCase());
      securityId = createdId ?? this.nextSecurity++;
      if (createdId === undefined) {
        this.createdSecurityNames.set(name.toLowerCase(), securityId);
        this.createdRefs.set(securityId, ref);
        this.securityOps.push({ type: 'saveSecurity', securityId, name, isin: ref.isin?.toUpperCase() ?? null, symbol: ref.symbol, excelCode: null });
      }
    }
    this.securityIdByKey.set(planned.key, securityId);
    return securityId;
  }

  /** Alle Vorgänge eines Wertpapiers nach dem Entwurf, nach Datum sortiert. */
  trades(securityId: number): Trade[] {
    const ids = new Set<number>(
      (this.db.prepare('SELECT id FROM trades WHERE security_id = ?').all(securityId) as { id: number }[]).map((row) => row.id),
    );
    for (const id of [...this.added.keys(), ...this.changed.keys()]) ids.add(id);
    const out: Trade[] = [];
    for (const id of ids) {
      const current = this.current(id);
      if (current && current.securityId === securityId) out.push(current);
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  }

  /** Ein Vorgang wie im Entwurf; null, wenn er entfernt ist. */
  get(tradeId: number): Trade | null {
    return this.current(tradeId);
  }

  /** Alle Wertpapiere der Datenbank und des Entwurfs, aufsteigend nach Id. */
  securityIds(): number[] {
    const ids = new Set<number>((this.db.prepare('SELECT id FROM securities').all() as { id: number }[]).map((row) => row.id));
    for (const trade of [...this.added.values(), ...this.changed.values()]) ids.add(trade.securityId);
    return [...ids].sort((a, b) => a - b);
  }

  /** Name, ISIN und Kürzel eines Wertpapiers; im Entwurf angelegte Wertpapiere aus ihrem Beleg. */
  securityRef(securityId: number): SecurityRef {
    if (this.db.prepare('SELECT id FROM securities WHERE id = ?').get(securityId) !== undefined) {
      const { security } = getSecurity(this.db, securityId);
      return { name: security.name, isin: security.isin, symbol: security.symbol };
    }
    const ref = this.createdRefs.get(securityId);
    if (!ref) throw new Error('The security is unknown.');
    return ref;
  }

  /** Vorgänge eines Wertpapiers, wie sie in der Datenbank vor diesem Import stehen. */
  committedTrades(securityId: number): Trade[] {
    const rows = this.db.prepare('SELECT id FROM trades WHERE security_id = ?').all(securityId) as { id: number }[];
    return rows.map((row) => getTrade(this.db, row.id));
  }

  /** Kurse eines Wertpapiers nach dem Entwurf, nach Monat sortiert. */
  prices(securityId: number): MonthPrice[] {
    const base = this.db.prepare('SELECT id FROM securities WHERE id = ?').get(securityId) !== undefined
      ? getSecurity(this.db, securityId).prices : [];
    const merged = new Map(base.map((price) => [price.month, price] as const));
    for (const [month, price] of this.priceChanges.get(securityId) ?? []) {
      merged.set(month, {
        month, value: { micro: price.micro, expression: null }, date: price.date, source: 'statement', provider: price.provider,
        excel: merged.get(month)?.excel ?? null,
      });
    }
    return [...merged.values()].sort((a, b) => a.month.localeCompare(b.month));
  }

  /** Legt einen neuen Vorgang an. Die Herkunft ist optional. */
  add(trade: TradeInput, origin?: TradeOrigin): number {
    const id = this.nextTrade++;
    this.added.set(id, trade);
    if (origin) this.origins.set(id, [origin]);
    return id;
  }

  /** Ersetzt einen Vorgang. Ein neuer Vorgang wird ersetzt, ein vorhandener geändert. */
  put(tradeId: number, trade: TradeInput): void {
    this.assertLive(tradeId);
    if (this.added.has(tradeId)) this.added.set(tradeId, trade);
    else this.changed.set(tradeId, trade);
  }

  /** Entfernt einen Vorgang. Ein im Entwurf angelegter Vorgang verschwindet ganz, ohne Operation. */
  remove(tradeId: number): void {
    this.assertLive(tradeId);
    this.origins.delete(tradeId);
    if (this.added.delete(tradeId)) return;
    this.changed.delete(tradeId);
    this.removed.add(tradeId);
  }

  /** Setzt die Herkunft eines Vorgangs aus einem Dokument. Gleicher Schlüssel und Teil ersetzt die alte Herkunft. */
  originate(tradeId: number, origin: TradeOrigin): void {
    this.assertLive(tradeId);
    const others = (this.origins.get(tradeId) ?? []).filter((o) => !(o.broker === origin.broker && o.fingerprint === origin.fingerprint && o.part === origin.part));
    this.origins.set(tradeId, [...others, origin]);
  }

  /** Merkt einen Kurs aus einem Dokument. */
  setPrice(securityId: number, price: { month: string; micro: number; date: string; provider: Broker }): void {
    const months = this.priceChanges.get(securityId) ?? new Map<string, { micro: number; date: string | null; provider: Broker }>();
    months.set(price.month, { micro: price.micro, date: price.date, provider: price.provider });
    this.priceChanges.set(securityId, months);
  }

  /** Merkt ein Dokument ohne Vorgang. */
  skip(entry: DocumentMemory['skipped'][number]): void {
    if (this.skips.some((row) => row.broker === entry.broker && row.fingerprint === entry.fingerprint)) return;
    this.skips.push(entry);
  }

  /** Entfernt den Merker eines übersprungenen Dokuments, wenn es jetzt als neuer Vorgang übernommen wird. */
  unskip(broker: Broker, fingerprint: string): void {
    this.unskips.push({ broker, fingerprint });
  }

  /** Verknüpft eine Depotnummer mit einem Depot. Ohne gedruckte Nummer ist nichts zu merken. */
  number(ref: DepotRef, depotId: number): void {
    if (ref.number === null) return;
    this.numbers.set(`${ref.broker}|${ref.number}`, { broker: ref.broker, number: ref.number, depotId });
  }

  /** Merkt eine gelassene Abweichung. difference null entfernt den Merker. */
  mark(depotId: number, securityId: number, difference: number | null): void {
    this.marks.set(`${depotId}|${securityId}`, { depotId, securityId, difference });
  }

  /** Alle Operationen in fester Reihenfolge. Ohne Änderung ist die Liste leer. */
  ops(): PortfolioOp[] {
    const ops: PortfolioOp[] = [...this.depotOps];
    for (const { broker, number, depotId } of this.numbers.values()) {
      const existing = this.memory.numbers.find((row) => row.broker === broker && row.number === number);
      if (existing?.depotId !== depotId) ops.push({ type: 'setDepotNumber', broker, number, depotId });
    }
    ops.push(...this.securityOps, ...this.aliasOps);

    const removed = [...this.removed].sort((a, b) => a - b);
    for (const tradeId of removed) ops.push({ type: 'deleteTrade', tradeId });
    for (const [tradeId, trade] of this.added) ops.push({ type: 'saveTrade', tradeId, trade });
    for (const [tradeId, trade] of this.changed) {
      if (tradeKey(trade) !== tradeKey(withoutId(getTrade(this.db, tradeId)))) ops.push({ type: 'saveTrade', tradeId, trade });
    }

    for (const [tradeId, list] of this.origins) {
      if (this.removed.has(tradeId)) continue;
      for (const origin of list) {
        const known = this.memory.origins.some((row) => row.tradeId === tradeId && sameOrigin(origin, row));
        if (!known) ops.push({ type: 'setTradeOrigin', tradeId, origin });
      }
    }

    for (const entry of this.skips) {
      const known = this.memory.skipped.some((row) => row.broker === entry.broker && row.fingerprint === entry.fingerprint);
      if (!known) ops.push({ type: 'skipDocument', broker: entry.broker, fingerprint: entry.fingerprint, facts: entry.facts, kind: entry.kind, on: true });
    }
    for (const { broker, fingerprint } of this.unskips) {
      const row = this.memory.skipped.find((entry) => entry.broker === broker && entry.fingerprint === fingerprint);
      if (row) ops.push({ type: 'skipDocument', broker, fingerprint, facts: row.facts, kind: row.kind, on: false });
    }

    for (const [securityId, months] of this.priceChanges) {
      const stored = this.db.prepare('SELECT id FROM securities WHERE id = ?').get(securityId) !== undefined
        ? new Map(getSecurity(this.db, securityId).prices.map((price) => [price.month, price] as const)) : new Map<string, MonthPrice>();
      for (const [month, price] of months) {
        const current = stored.get(month);
        const same = current?.value?.micro === price.micro && current.date === price.date && current.provider === price.provider && current.source === 'statement';
        if (!same) {
          ops.push({
            type: 'setPrice', securityId, month, value: { micro: price.micro, expression: null }, date: price.date,
            source: 'statement', provider: price.provider,
          });
        }
      }
    }

    for (const mark of this.marks.values()) {
      const existing = this.memory.marks.find((row) => row.depotId === mark.depotId && row.securityId === mark.securityId);
      if ((existing?.difference ?? null) !== mark.difference) {
        ops.push({ type: 'setQuantityMark', depotId: mark.depotId, securityId: mark.securityId, difference: mark.difference });
      }
    }
    return ops;
  }

  /** Der Vorgang aus dem Entwurf: neu, geändert oder unverändert aus der Datenbank. null, wenn er entfernt ist. */
  private current(tradeId: number): Trade | null {
    if (this.removed.has(tradeId)) return null;
    const input = this.added.get(tradeId) ?? this.changed.get(tradeId);
    if (input) return { id: tradeId, ...input };
    return getTrade(this.db, tradeId);
  }

  /** Wirft, wenn der Vorgang weder im Entwurf angelegt noch in der Datenbank vorhanden ist oder entfernt wurde. */
  private assertLive(tradeId: number): void {
    if (this.removed.has(tradeId)) throw new UnresolvedConflictsError('Der Vorgang ist in diesem Import schon entfernt.');
    if (this.added.has(tradeId)) return;
    getTrade(this.db, tradeId);
  }
}
