import { expect, test } from 'vitest';
import { previewTrade } from '../src/portfolio';
import { numbered, S, trade } from './portfolio-helpers';

const two = () => [trade('buy', '2026-01-05', 10, 500_00), trade('buy', '2026-02-05', 10, 700_00)];

test('a sale shows the gain of the oldest shares', () => {
  expect(previewTrade({ trades: numbered(...two()), prices: [] }, trade('sell', '2026-03-05', 10, 650_00), null)).toEqual({
    quantityBefore: 20 * S, quantityAfter: 10 * S, availableQuantity: 20 * S, investPerShareMicro: 70_000_000, gainCents: 150_00, oversold: null,
  });
});

test('a sale beyond the holdings names itself', () => {
  expect(previewTrade({ trades: numbered(...two()), prices: [] }, trade('sell', '2026-03-05', 25, 1), null))
    .toMatchObject({ availableQuantity: 20 * S, oversold: { date: '2026-03-05', own: true } });
});

test('an edit that uncovers a later sale names that sale', () => {
  const trades = numbered(...two(), trade('sell', '2026-03-05', 18, 1));
  expect(previewTrade({ trades, prices: [] }, trade('buy', '2026-01-05', 5, 250_00), 1).oversold).toEqual({ date: '2026-03-05', own: false });
});

test('only the depot and shares without one are available', () => {
  const trades = numbered(trade('buy', '2026-01-01', 5, 1, { depotId: 1 }), trade('buy', '2026-01-01', 3, 1), trade('buy', '2026-01-01', 9, 1, { depotId: 2 }));
  expect(previewTrade({ trades, prices: [] }, trade('sell', '2026-02-01', 1, 1, { depotId: 1 }), null).availableQuantity).toBe(8 * S);
});

test('a missing invest anywhere in the list gives no gain, even for known lots', () => {
  const trades = numbered(trade('open', '2026-01-01', 5, null, { depotId: 2 }), trade('buy', '2026-01-02', 5, 50_00, { depotId: 1 }));
  expect(previewTrade({ trades, prices: [] }, trade('sell', '2026-02-01', 1, 1, { depotId: 1 }), null))
    .toMatchObject({ gainCents: null, investPerShareMicro: null });
});

test('an unknown invest gives no gain', () => {
  expect(previewTrade({ trades: numbered(trade('open', '2026-01-01', 5, null)), prices: [] }, trade('sell', '2026-02-01', 1, 1), null))
    .toMatchObject({ gainCents: null, investPerShareMicro: null });
});
