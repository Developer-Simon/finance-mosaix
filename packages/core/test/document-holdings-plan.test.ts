import { beforeEach, describe, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import type { DocumentDecisions } from '../src/documents';
import { planHoldings } from '../src/documents/holdings';
import type { HoldingsDoc, DocumentFile } from '../src/documents/types';
import type { LedgerHistory } from '../src/ledger/history';
import { getSecurity, valueOf } from '../src/portfolio';
import { MICRO_PER_EURO, type PriceSource, UNITS_PER_SHARE } from '../src/portfolio/types';
import { lotsOn } from '../src/portfolio/calc';
import { getTrade } from '../src/portfolio/store';
import type { TradeInput } from '../src/portfolio/types';
import { apply, contextFor, EXAMPLE, file } from './document-helpers';
import { S, saves, security, setup, split, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;

// Depot 1 ist das Scalable-Depot des Beispiels, Wertpapier 1 der Beispiel ETF.
beforeEach(() => {
  ({ db, history } = setup());
  history.apply([
    security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }),
    { type: 'saveDepot', depotId: 1, name: 'Scalable', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 1 },
  ]);
});

/** Depotauszug mit einer Position zu `eur` je Stück, Kurs vom Tag `priceDate`. Zehn Stück. */
const held = (date: string, priceDate: string, eur: number): HoldingsDoc => {
  const quantity = 10 * UNITS_PER_SHARE;
  const micro = eur * MICRO_PER_EURO;
  return {
    form: 'holdings', depot: { broker: 'scalable', number: '2345678901' }, date, scope: 'all', omitted: [],
    positions: [{ security: { ...EXAMPLE }, quantity, digits: 0, priceMicro: micro, priceDate, valueCents: valueOf(quantity, micro), costCents: null }],
  };
};

/** Kurs im Bestand der Datenbank, wie ihn ein früherer Import gesetzt hat. */
const stored = (month: string, eur: number, source: PriceSource, date: string | null): void => {
  history.apply([{ type: 'setPrice', securityId: 1, month, value: { micro: eur * MICRO_PER_EURO, expression: null }, date, source, provider: 'scalable' }]);
};

const KEY = 'price|scalable|2345678901|2026-03-31|isin:ie00b0000001';

const run = (files: DocumentFile[], decisions: DocumentDecisions = {}) => {
  const ctx = contextFor(db, files, decisions);
  return { ctx, planned: planHoldings(files, ctx) };
};

const priceIn = (month: string): number | null => getSecurity(db, 1).prices.find((p) => p.month === month)?.value?.micro ?? null;

test('a price without an app price is taken', () => {
  const { ctx, planned } = run([file(held('2026-03-31', '2026-03-28', 50))]);
  expect(planned).toHaveLength(1);
  expect(planned[0]!.prices).toEqual([{
    key: KEY, securityKey: 'isin:ie00b0000001', month: '2026-03', micro: 50 * MICRO_PER_EURO, appMicro: null, state: 'new', choice: 'take',
  }]);
  apply(db, ctx.draft);
  expect(priceIn('2026-03')).toBe(50 * MICRO_PER_EURO);
});

test('an online price is replaced by the statement', () => {
  stored('2026-03', 45, 'online', '2026-03-20');
  const { ctx, planned } = run([file(held('2026-03-31', '2026-03-28', 50))]);
  expect(planned[0]!.prices).toMatchObject([{ state: 'new', choice: 'take', appMicro: 45 * MICRO_PER_EURO }]);
  apply(db, ctx.draft);
  expect(priceIn('2026-03')).toBe(50 * MICRO_PER_EURO);
});

test('a statement price on the same date is replaced, one from a later date is not', () => {
  stored('2026-03', 45, 'statement', '2026-03-28');
  expect(run([file(held('2026-03-31', '2026-03-28', 50))]).planned[0]!.prices).toMatchObject([{ state: 'new', choice: 'take' }]);
  stored('2026-03', 45, 'statement', '2026-03-30');
  expect(run([file(held('2026-03-31', '2026-03-28', 50))]).planned[0]!.prices).toEqual([]);
});

test('a manual price with another value is a conflict without a decision', () => {
  stored('2026-03', 45, 'manual', '2026-03-20');
  const { ctx, planned } = run([file(held('2026-03-31', '2026-03-28', 50))]);
  expect(planned[0]!.prices).toMatchObject([{ state: 'conflict', choice: null, appMicro: 45 * MICRO_PER_EURO }]);
  apply(db, ctx.draft);
  expect(priceIn('2026-03')).toBe(45 * MICRO_PER_EURO);
});

for (const source of ['manual', 'excel'] as const) {
  test(`a ${source} price is a conflict that the decision settles`, () => {
    stored('2026-03', 45, source, '2026-03-20');
    const take = run([file(held('2026-03-31', '2026-03-28', 50))], { prices: { [KEY]: 'take' } });
    expect(take.planned[0]!.prices).toMatchObject([{ state: 'conflict', choice: 'take' }]);
    apply(db, take.ctx.draft);
    expect(priceIn('2026-03')).toBe(50 * MICRO_PER_EURO);
  });
}

test('keeping a conflicting price leaves the app value', () => {
  stored('2026-03', 45, 'manual', '2026-03-20');
  const { ctx, planned } = run([file(held('2026-03-31', '2026-03-28', 50))], { prices: { [KEY]: 'keep' } });
  expect(planned[0]!.prices).toMatchObject([{ state: 'conflict', choice: 'keep' }]);
  apply(db, ctx.draft);
  expect(priceIn('2026-03')).toBe(45 * MICRO_PER_EURO);
});

test('an equal position value counts once and adds no row', () => {
  stored('2026-03', 50, 'manual', '2026-03-20');
  const { planned } = run([file(held('2026-03-31', '2026-03-28', 50))]);
  expect(planned[0]!.equalPrices).toBe(1);
  expect(planned[0]!.prices).toEqual([]);
});

test('the same price again is equal although quantity times price misses the printed value', () => {
  stored('2026-03', 50, 'statement', '2026-03-28');
  const statement = held('2026-03-31', '2026-03-28', 50);
  statement.positions[0]!.valueCents += 1;
  const { planned } = run([file(statement)]);
  expect(planned[0]!.equalPrices).toBe(1);
  expect(planned[0]!.prices).toEqual([]);
});

test('two equal statements count once', () => {
  const f = file(held('2026-03-31', '2026-03-28', 50));
  const { planned } = run([f, f]);
  expect(planned).toHaveLength(1);
  expect(planned[0]!.prices).toHaveLength(1);
});

test('a later statement sees the price an earlier one took', () => {
  const first = file(held('2026-03-31', '2026-03-28', 50));
  const second = file(held('2026-04-30', '2026-03-27', 45));
  const { planned } = run([second, first]);
  expect(planned.map((p) => p.date)).toEqual(['2026-03-31', '2026-04-30']);
  expect(planned[0]!.prices).toMatchObject([{ choice: 'take' }]);
  expect(planned[1]!.prices).toEqual([]);
});

test('the price lands in the month of its price date, not of the statement', () => {
  const { planned } = run([file(held('2026-04-30', '2026-03-31', 50))]);
  expect(planned[0]!.prices).toMatchObject([{ month: '2026-03', key: 'price|scalable|2345678901|2026-04-30|isin:ie00b0000001' }]);
});

/** Depotauszug mit einer Position: Stück in Einheiten, gedruckte Stellen, Invest optional, Kurs 100 Euro je Stück. */
const stock = (date: string, units: number, digits: number, costCents: number | null = null, positions: HoldingsDoc['positions'] = []): HoldingsDoc => ({
  form: 'holdings', depot: { broker: 'scalable', number: '2345678901' }, date, scope: 'all', omitted: [],
  positions: positions.length > 0 ? positions : [{
    security: { ...EXAMPLE }, quantity: units, digits, priceMicro: 100 * MICRO_PER_EURO, priceDate: date,
    valueCents: valueOf(units, 100 * MICRO_PER_EURO), costCents,
  }],
});

const QKEY = 'quantity|scalable|2345678901|2026-03-31|isin:ie00b0000001';

/** Vorgänge aus der Datenbank, nach Id. */
const trades = () => (db.prepare('SELECT id FROM trades ORDER BY id').all() as { id: number }[]).map((row) => getTrade(db, row.id));

/** Vorgänge in die Datenbank schreiben, ohne Import. */
const addTrades = (...list: TradeInput[]): void => {
  history.apply(saves(db, ...list));
};

/** Lose des Wertpapiers 1 am Ende der Zeit, mit Invest. */
const lotsDepot1 = () => lotsOn(trades().filter((t) => t.securityId === 1), '9999-12-31')
  .map((lot) => ({ depotId: lot.depotId, quantity: lot.quantity, costCents: lot.costCents }));

describe('Stückzahlen', () => {
  test('leeres Depot mit Invest: Vorschlag Anfangsbestand, Entscheidung legt ihn mit dem Invest an', () => {
    const { planned } = run([file(stock('2026-03-31', 10 * S, 0, 500_00))]);
    expect(planned[0]!.quantities).toEqual([{
      key: QKEY, securityKey: 'isin:ie00b0000001', statement: 10 * S, app: 0, loose: 0, options: ['add', 'leave'], addAs: 'open', noPrice: false, choice: null,
    }]);
    const again = run([file(stock('2026-03-31', 10 * S, 0, 500_00))], { quantities: { [QKEY]: 'add' } });
    expect(again.planned[0]!.quantities[0]).toMatchObject({ choice: 'add', addAs: 'open' });
    apply(db, again.ctx.draft);
    expect(lotsDepot1()).toEqual([{ depotId: 1, quantity: 10 * S, costCents: 500_00 }]);
  });

  test('leeres Depot ohne Invest: der Anfangsbestand hat kein Invest', () => {
    const { ctx, planned } = run([file(stock('2026-03-31', 10 * S, 0, null))], { quantities: { [QKEY]: 'add' } });
    expect(planned[0]!.quantities[0]).toMatchObject({ addAs: 'open', choice: 'add' });
    apply(db, ctx.draft);
    expect(trades()).toEqual([expect.objectContaining({ kind: 'open', amountCents: null, estimated: true, source: 'statement', date: '2026-03-31' })]);
  });

  test('Abweichung nach oben wird ein Kauf zum Kurs des Auszugs', () => {
    addTrades(trade('buy', '2026-01-05', 5, 500_00, { depotId: 1 }));
    const { ctx, planned } = run([file(stock('2026-03-31', 10 * S, 0))], { quantities: { [QKEY]: 'add' } });
    expect(planned[0]!.quantities[0]).toMatchObject({ app: 5 * S, loose: 0, addAs: 'buy', options: ['add', 'leave'] });
    apply(db, ctx.draft);
    expect(trades()).toContainEqual(expect.objectContaining({ kind: 'buy', quantity: 5 * S, amountCents: 500_00, estimated: true, date: '2026-03-31' }));
  });

  test('Abweichung nach unten wird ein Verkauf', () => {
    addTrades(trade('buy', '2026-01-05', 10, 1000_00, { depotId: 1 }));
    const { ctx, planned } = run([file(stock('2026-03-31', 7 * S, 0))], { quantities: { [QKEY]: 'add' } });
    expect(planned[0]!.quantities[0]).toMatchObject({ addAs: 'sell' });
    apply(db, ctx.draft);
    expect(trades()).toContainEqual(expect.objectContaining({ kind: 'sell', quantity: 3 * S, amountCents: 300_00, estimated: true }));
  });

  test('loser Bestand erklärt die Abweichung: assign gibt ihm das Depot', () => {
    addTrades(trade('buy', '2026-01-05', 10, 1000_00, { depotId: null }));
    const { ctx, planned } = run([file(stock('2026-03-31', 10 * S, 0))], { quantities: { [QKEY]: 'assign' } });
    expect(planned[0]!.quantities[0]).toMatchObject({ loose: 10 * S, options: ['add', 'leave', 'assign'], choice: 'assign' });
    apply(db, ctx.draft);
    expect(lotsDepot1()).toEqual([{ depotId: 1, quantity: 10 * S, costCents: 1000_00 }]);
  });

  test('Bestand 12,500049 bei gedruckten 12.5000 gibt keine Zeile', () => {
    addTrades(trade('buy', '2026-01-05', 12.500049, 1250_00, { depotId: 1 }));
    expect(run([file(stock('2026-03-31', 12.5 * S, 4))]).planned[0]!.quantities).toEqual([]);
  });

  test('fehlende Position mit ISIN bekommt Sollwert null; ohne ISIN nur bei Scope all', () => {
    history.apply([security(2, 'Ohne ISIN', { isin: null })]);
    addTrades(
      trade('buy', '2026-01-05', 4, 400_00, { depotId: 1 }),
      trade('buy', '2026-01-05', 2, 200_00, { depotId: 1, securityId: 2 }),
    );
    const empty = { ...stock('2026-03-31', 0, 0), positions: [] };
    const all = run([file(empty)]).planned[0]!.quantities;
    expect(all.map((q) => [q.securityKey, q.statement, q.app, q.addAs])).toEqual([
      ['isin:ie00b0000001', 0, 4 * S, 'sell'],
      ['name:ohne isin', 0, 2 * S, 'sell'],
    ]);
    const isin = run([file({ ...empty, scope: 'isin' })]).planned[0]!.quantities;
    expect(isin.map((q) => q.securityKey)).toEqual(['isin:ie00b0000001']);
  });

  test('ein späterer Auszug sieht die ergänzte Abweichung nicht mehr', () => {
    addTrades(trade('buy', '2026-01-05', 5, 500_00, { depotId: 1 }));
    const first = file(stock('2026-03-31', 10 * S, 0));
    const second = file(stock('2026-04-30', 10 * S, 0));
    const { ctx, planned } = run([first, second], { quantities: { [QKEY]: 'add' } });
    expect(planned.map((p) => p.quantities.length)).toEqual([1, 0]);
    apply(db, ctx.draft);
  });

  test('gelassene Abweichung ist beim zweiten Import still und kommt nach neuem Kauf wieder', () => {
    addTrades(trade('buy', '2026-01-05', 5, 500_00, { depotId: 1 }));
    const first = run([file(stock('2026-03-31', 10 * S, 0))], { quantities: { [QKEY]: 'leave' } });
    apply(db, first.ctx.draft);
    expect(run([file(stock('2026-04-30', 10 * S, 0))]).planned[0]!.quantities).toEqual([]);
    addTrades(trade('buy', '2026-04-10', 3, 300_00, { depotId: 1 }));
    const later = run([file(stock('2026-05-31', 10 * S, 0))]).planned[0]!.quantities;
    expect(later).toMatchObject([{ addAs: 'buy', app: 8 * S, statement: 10 * S }]);
  });

  test('ohne Entscheidung gilt die Abweichung im nächsten Auszug als gelassen', () => {
    addTrades(trade('buy', '2026-01-05', 5, 500_00, { depotId: 1 }));
    const { planned } = run([file(stock('2026-03-31', 10 * S, 0)), file(stock('2026-04-30', 10 * S, 0))]);
    expect(planned.map((p) => p.quantities.length)).toEqual([1, 0]);
  });

  test('ein Split vor dem Stichtag wird eingerechnet', () => {
    addTrades(trade('buy', '2026-01-05', 10, 1000_00, { depotId: 1 }), split('2026-02-01', 2, 1, { securityId: 1 }));
    expect(run([file(stock('2026-03-31', 20 * S, 0))]).planned[0]!.quantities).toEqual([]);
  });

  test('ein halbes Stück ohne Position im Auszug gibt eine Zeile mit Sollwert 0', () => {
    addTrades(trade('buy', '2026-01-05', 0.5, 50_00, { depotId: 1 }));
    const empty = { ...stock('2026-03-31', 0, 0), positions: [] };
    expect(run([file(empty)]).planned[0]!.quantities).toMatchObject([{ statement: 0, app: S / 2, loose: 0, addAs: 'sell' }]);
  });

  test('assign gibt auch Verkäufen ohne Depot bis zum Stichtag das Depot', () => {
    addTrades(
      trade('buy', '2026-01-05', 10, 1000_00, { depotId: null }),
      trade('sell', '2026-02-05', 4, 400_00, { depotId: null }),
    );
    const { ctx, planned } = run([file(stock('2026-03-31', 6 * S, 0))], { quantities: { [QKEY]: 'assign' } });
    expect(planned[0]!.quantities[0]).toMatchObject({ loose: 6 * S, choice: 'assign' });
    apply(db, ctx.draft);
    expect(lotsDepot1().map((lot) => [lot.depotId, lot.quantity])).toEqual([[1, 6 * S]]);
    expect(trades().filter((t) => t.securityId === 1 && t.depotId === null)).toEqual([]);
  });
});

test('zwei verschiedene Auszüge mit Depot und Stichtag: scope all zählt vor isin', () => {
  const narrow = file({ ...held('2026-03-31', '2026-03-28', 50), scope: 'isin' }, 'isin.pdf');
  const wide = file(held('2026-03-31', '2026-03-28', 45), 'all.pdf');
  for (const files of [[narrow, wide], [wide, narrow]]) {
    const { planned } = run(files);
    expect(planned).toHaveLength(1);
    expect(planned[0]!.prices).toMatchObject([{ key: KEY, micro: 45 * MICRO_PER_EURO }]);
  }
});

test('zwei verschiedene Auszüge mit Depot und Stichtag und gleichem Scope: die kleinste sha256 zählt', () => {
  const a: DocumentFile = { fileName: 'a.pdf', sha256: 'bb', document: held('2026-03-31', '2026-03-28', 50) };
  const b: DocumentFile = { fileName: 'b.pdf', sha256: 'aa', document: held('2026-03-31', '2026-03-28', 45) };
  for (const files of [[a, b], [b, a]]) {
    const { planned } = run(files);
    expect(planned).toHaveLength(1);
    expect(planned[0]!.prices).toMatchObject([{ key: KEY, micro: 45 * MICRO_PER_EURO }]);
  }
});

describe('Stückzahlen ohne Kurs', () => {
  test('without a price, adding a sale is refused in the review instead of on apply', () => {
    addTrades(trade('open', '2026-01-05', 4, null, { depotId: 1 }));
    const empty = { ...stock('2026-03-31', 0, 0), positions: [] };
    const { ctx, planned } = run([file(empty)], { quantities: { [QKEY]: 'add' } });
    expect(() => apply(db, ctx.draft)).not.toThrow();
    expect(planned[0]!.quantities[0]).toMatchObject({ addAs: 'sell', noPrice: true, choice: null });
  });
});
