import { OversoldError } from '../errors';
import { holdingAt, quantityBefore, sortTrades, unitPrice, type Holding } from './calc';
import type { MonthPrice, Trade, TradeInput } from './types';

/** Vorschau eines Vorgangs vor dem Speichern. */
export interface TradePreview {
  /** Bestand aller Depots vor dem Vorgang und am Ende seines Tages. */
  quantityBefore: number; quantityAfter: number;
  /** Beim Verkauf verfügbar: Stücke des Depots und Stücke ohne Depotangabe. Ohne Depot alle. */
  availableQuantity: number;
  /** Invest je Stück am Ende des Tages in Millionstel Euro; null ohne Bestand oder wenn ein Invest fehlt. */
  investPerShareMicro: number | null;
  /** Nur Verkauf: Betrag minus Invest nach FIFO; null, wenn ein Invest fehlt. */
  gainCents: number | null;
  /** own: der Vorgang selbst ist nicht gedeckt, sonst ein späterer Verkauf. */
  oversold: { date: string; own: boolean } | null;
}

/** Ergebnis einer Rechnung: der Stand, oder das Datum des ersten nicht gedeckten Verkaufs. */
type Outcome = { holding: Holding } | { oversoldDate: string };

/** Stand am Ende der Liste. Nicht gedeckte Verkäufe kommen als Datum zurück, nicht als Fehler. */
function outcome(list: readonly Trade[]): Outcome {
  try {
    return { holding: holdingAt(list, [], '9999-12') };
  } catch (error) {
    if (error instanceof OversoldError) return { oversoldDate: error.date };
    throw error;
  }
}

const holdingOf = (o: Outcome): Holding | null => ('holding' in o ? o.holding : null);

/** Vorgänge bis einschließlich `day`. */
const onDay = (list: readonly Trade[], day: string): Trade[] => list.filter((t) => t.date <= day);

/**
 * Vorschau eines Vorgangs. Bei `editId` ersetzt er den Vorgang mit dieser Id, sonst hängt er mit der nächsten freien Id an.
 * `prices` wird für die Vorschau nicht gebraucht und ist nur der Vollständigkeit halber im Eingang.
 */
export function previewTrade(
  data: { trades: readonly Trade[]; prices: readonly MonthPrice[] }, input: TradeInput, editId: number | null,
): TradePreview {
  const id = editId ?? Math.max(0, ...data.trades.map((t) => t.id)) + 1;
  const before = data.trades.filter((t) => t.id !== editId);
  const after: Trade[] = [...before, { ...input, id }];
  const sorted = sortTrades(after);
  // Alles bis einschließlich des neuen Vorgangs, und dasselbe ohne ihn.
  const prefix = sorted.slice(0, sorted.findIndex((t) => t.id === id) + 1);
  const beforeNew = prefix.slice(0, -1);
  const beforeDay = onDay(before, input.date);
  const afterDay = onDay(after, input.date);
  // Ein Invest fehlt, sobald irgendein Anfangsbestand in der Liste keinen Betrag hat.
  const missingInvest = after.some((t) => t.kind === 'open' && t.amountCents === null);

  let oversold: TradePreview['oversold'] = null;
  const ownOutcome = outcome(prefix);
  if ('oversoldDate' in ownOutcome) {
    oversold = { date: ownOutcome.oversoldDate, own: true };
  } else {
    const full = outcome(sorted);
    if ('oversoldDate' in full) oversold = { date: full.oversoldDate, own: false };
  }
  const ownOversold = oversold?.own === true;

  // Ist der Vorgang selbst nicht gedeckt, bleibt der Bestand wie vorher. Sonst zählt der Stand am Tag,
  // und wenn auch der nicht rechnet, der Stand bis einschließlich des Vorgangs.
  const beforeHolding = holdingOf(outcome(beforeDay));
  const shown = ownOversold
    ? beforeHolding
    : (holdingOf(outcome(afterDay)) ?? holdingOf(ownOutcome) ?? beforeHolding);

  const quantityBeforeDay = quantityBefore(beforeDay, '9999-12');
  const available = beforeHolding === null ? 0
    : input.depotId === null ? beforeHolding.quantity
    : beforeHolding.lots.filter((l) => l.depotId === input.depotId || l.depotId === null).reduce((sum, l) => sum + l.quantity, 0);

  let gainCents: number | null = null;
  if (input.kind === 'sell' && !ownOversold && !missingInvest && input.amountCents !== null) {
    const withNew = holdingOf(ownOutcome);
    const withoutNew = holdingOf(outcome(beforeNew));
    if (withNew !== null && withoutNew !== null) gainCents = withNew.realisedCents - withoutNew.realisedCents;
  }

  return {
    quantityBefore: quantityBeforeDay,
    quantityAfter: ownOversold ? quantityBeforeDay : quantityBefore(afterDay, '9999-12'),
    availableQuantity: available,
    investPerShareMicro: missingInvest || shown === null || shown.quantity === 0 ? null : unitPrice(shown.investCents, shown.quantity),
    gainCents,
    oversold,
  };
}
