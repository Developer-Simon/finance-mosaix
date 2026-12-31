import { describe, expect, test } from 'vitest';
import {
  computedAmount, emptyTrade, formOfTrade, parseTrade, withKindOf,
  type TradeForm,
} from '../../src/renderer/src/portfolio/tradeForm';
import type { Trade } from '@mosaix/core/portfolio';

const today = '2026-12-28';
const dates = { today, month: '2026-12' };
const options = { today, month: '2026-12', securityId: 1, lastDepotId: 2 };

function buyForm(patch: Partial<TradeForm> = {}): TradeForm {
  return { ...emptyTrade(options), quantity: '3', price: '33,33', fee: '1', ...patch };
}

function trade(patch: Partial<Trade> = {}): Trade {
  return {
    id: 7, securityId: 1, depotId: 2, kind: 'buy', date: '2026-12-10', quantity: 300_000_000,
    amountCents: 10099, feeCents: 100, priceMicro: 33_330_000, split: null,
    source: 'manual', estimated: false, transactionId: null, ...patch,
  };
}

describe('Form: Betrag', () => {
  test('Kauf und Verkauf rechnen aus Stück, Kurs und Gebühr', () => {
    expect(computedAmount(buyForm())).toBe(10099);
    expect(computedAmount(buyForm({ kind: 'sell' }))).toBe(9899);
  });

  test('Verkauf rechnet nie unter null', () => {
    expect(computedAmount(buyForm({ kind: 'sell', quantity: '1', price: '0,5', fee: '10' }))).toBe(0);
  });

  test('ohne gültige Stückzahl oder Kurs gibt es keinen Betrag', () => {
    expect(computedAmount(buyForm({ quantity: '' }))).toBeNull();
    expect(computedAmount(buyForm({ price: '' }))).toBeNull();
  });
});

describe('Form: Artwechsel und Übernahme', () => {
  test('Artwechsel behält Datum und Depot', () => {
    const sell = withKindOf(buyForm({ date: '2026-12-10', depotId: 2 }), 'sell', dates);
    expect(sell.kind).toBe('sell');
    expect(sell.date).toBe('2026-12-10');
    expect(sell.depotId).toBe(2);
  });

  test('formOfTrade setzt amountFixed bei abweichendem Betrag und behält ihn nach geändertem Kurs', () => {
    const form = formOfTrade(trade({ amountCents: 9500 }));
    expect(form.amountFixed).toBe(true);
    expect(form.amount).toBe('95');
    const changed = { ...form, price: '40' };
    expect(parseTrade(changed, today)?.amountCents).toBe(9500);
  });

  test('formOfTrade setzt amountFixed nicht, wenn der Betrag passt', () => {
    expect(formOfTrade(trade()).amountFixed).toBe(false);
  });
});

describe('Form: Prüfung', () => {
  test('Datum nach heute ergibt null', () => {
    expect(parseTrade(buyForm({ date: '2027-01-01' }), today)).toBeNull();
  });

  test('Split 1 zu 1 ergibt null', () => {
    const split = withKindOf(buyForm(), 'split', dates);
    expect(parseTrade({ ...split, splitOld: '1', splitNew: '1' }, today)).toBeNull();
  });

  test('neues Wertpapier ohne Namen ergibt null', () => {
    expect(parseTrade(buyForm({ securityId: 'new' }), today)).toBeNull();
  });

  test('Kauf wird als Vorgang mit Cent, Stück in Hundertmillionsteln und Kurs in Millionstel übergeben', () => {
    expect(parseTrade(buyForm(), today)).toEqual({
      kind: 'buy', security: { id: 1 }, depot: { id: 2 }, date: today,
      quantity: 300_000_000, amountCents: 10099, feeCents: 100, priceMicro: 33_330_000, split: null,
    });
  });
});

describe('Form: Anfangsbestand und Split', () => {
  test('Wechsel zu Anfangsbestand setzt den Stichtag auf den Ersten des Monats', () => {
    const opening = withKindOf(buyForm(), 'open', dates);
    expect(opening.date).toBe('2026-12-01');
  });

  test('Artwechsel leert einen von Hand getippten Betrag', () => {
    const dividend = { ...buyForm({ kind: 'dividend', amount: '20', amountFixed: true }) };
    const buy = withKindOf(dividend, 'buy', dates);
    expect(buy.amount).toBe('');
    expect(buy.amountFixed).toBe(false);
    const filled = { ...buy, quantity: '3', price: '33,33', fee: '1' };
    expect(parseTrade(filled, today)?.amountCents).toBe(10099);
  });

  test('Stichtag ist höchstens heute', () => {
    const opening = withKindOf(buyForm(), 'open', { today: '2026-11-15', month: '2026-12' });
    expect(opening.date).toBe('2026-11-15');
  });

  test('leeres Invest wird amountCents null', () => {
    const opening = withKindOf(buyForm({ quantity: '50', price: '', fee: '' }), 'open', dates);
    expect(parseTrade({ ...opening, amount: '' }, today)).toEqual({
      kind: 'open', security: { id: 1 }, depot: { id: 2 }, date: '2026-12-01',
      quantity: 5_000_000_000, amountCents: null, feeCents: 0, priceMicro: null, split: null,
    });
  });

  test('Split liefert Stück null, ohne Depot und mit neu zu alt', () => {
    const split = withKindOf(buyForm(), 'split', dates);
    expect(parseTrade({ ...split, splitOld: '1', splitNew: '2' }, today)).toEqual({
      kind: 'split', security: { id: 1 }, depot: null, date: today,
      quantity: 0, amountCents: null, feeCents: 0, priceMicro: null, split: { new: 2, old: 1 },
    });
  });
});

test('ein Kauf über 0 € öffnet als Gutschrift', () => {
  expect(formOfTrade(trade({ amountCents: 0, feeCents: 0, priceMicro: null })).free).toBe(true);
  expect(formOfTrade(trade()).free).toBe(false);
});

describe('Form: Übertrag', () => {
  const transferForm = (patch: Partial<TradeForm> = {}): TradeForm =>
    ({ ...emptyTrade(options), kind: 'transfer', depotId: 1, toDepotId: 2, quantity: '2', ...patch });

  test('ohne Quelldepot, ohne Ziel oder mit gleichem Depot gibt es keinen Vorgang', () => {
    expect(parseTrade(transferForm({ depotId: null }), today)).toBeNull();
    expect(parseTrade(transferForm({ toDepotId: null }), today)).toBeNull();
    expect(parseTrade(transferForm({ toDepotId: 1 }), today)).toBeNull();
  });

  test('ein Übertrag zwischen zwei Depots nennt Quelle und Ziel, ohne Kurs, Gebühr und Betrag', () => {
    expect(parseTrade(transferForm(), today)).toEqual({
      kind: 'transfer', security: { id: 1 }, depot: { id: 1 }, toDepot: { id: 2 }, date: today,
      quantity: 200_000_000, amountCents: null, feeCents: 0, priceMicro: null, split: null,
    });
  });

  test('„fremdes Depot“ ergibt toDepot null', () => {
    expect(parseTrade(transferForm({ toDepotId: 'foreign' }), today)).toMatchObject({ kind: 'transfer', toDepot: null });
  });

  test('ein Übertrag öffnet mit seinem Zieldepot', () => {
    expect(formOfTrade(trade({ kind: 'transfer', toDepotId: 3 })).toDepotId).toBe(3);
    expect(formOfTrade(trade({ kind: 'transfer', toDepotId: null })).toDepotId).toBe('foreign');
    expect(formOfTrade(trade()).toDepotId).toBeNull();
  });
});
