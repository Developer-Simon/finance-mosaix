import { mulDiv, sortTrades, unitPrice } from './calc';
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

/** Ein Los mit unbekanntem Invest hat costCents null. */
interface Open { depotId: number | null; quantity: number; costCents: number | null }

interface Run {
  /** Lose am Ende des Tages, nur mit Stücken. */
  day: Open[];
  /** Invest je Verkauf nach FIFO; null, wenn ein Los kein Invest hat. */
  costs: Map<number, number | null>;
  /** Erster nicht gedeckter Verkauf. Er wird gekappt statt zu werfen. */
  oversold: Trade | null;
}

const copyLots = (lots: readonly Open[]): Open[] => lots.filter((l) => l.quantity > 0).map((l) => ({ ...l }));

/** Rechnet alle Vorgänge in Reihenfolge durch und hält den Stand am Ende von `day` fest. */
function run(trades: readonly Trade[], day: string): Run {
  const lots: Open[] = [];
  const costs = new Map<number, number | null>();
  let snapshot: Open[] | null = null;
  let oversold: Trade | null = null;
  for (const t of sortTrades(trades)) {
    if (snapshot === null && t.date > day) snapshot = copyLots(lots);
    if (t.kind === 'open' || t.kind === 'buy') {
      lots.push({ depotId: t.depotId, quantity: t.quantity, costCents: t.amountCents });
    } else if (t.kind === 'split' && t.split) {
      for (const lot of lots) lot.quantity = mulDiv(lot.quantity, t.split.new, t.split.old);
    } else if (t.kind === 'sell') {
      let open = t.quantity;
      let cost: number | null = 0;
      const own = lots.filter((l) => t.depotId === null || l.depotId === t.depotId);
      const queue = t.depotId === null ? own : [...own, ...lots.filter((l) => l.depotId === null)];
      for (const lot of queue) {
        if (open === 0) break;
        const take = Math.min(open, lot.quantity);
        if (take === 0) continue;
        // Der letzte Rest eines Loses nimmt den ganzen Restbetrag mit, damit kein Cent übrig bleibt.
        const part = lot.costCents === null ? null : take === lot.quantity ? lot.costCents : mulDiv(lot.costCents, take, lot.quantity);
        lot.costCents = lot.costCents === null || part === null ? null : lot.costCents - part;
        lot.quantity -= take;
        open -= take;
        cost = cost === null || part === null ? null : cost + part;
      }
      if (open > 0) {
        if (oversold === null) oversold = t;
        cost = null;
      }
      costs.set(t.id, cost);
    }
  }
  return { day: snapshot ?? copyLots(lots), costs, oversold };
}

const sumQuantity = (lots: readonly Open[]): number => lots.reduce((sum, l) => sum + l.quantity, 0);

/**
 * Vorschau eines Vorgangs. Bei `editId` ersetzt er den Vorgang mit dieser Id, sonst hängt er mit der nächsten freien Id an.
 * `prices` wird für die Vorschau nicht gebraucht und ist nur der Vollständigkeit halber im Eingang.
 */
export function previewTrade(
  data: { trades: readonly Trade[]; prices: readonly MonthPrice[] }, input: TradeInput, editId: number | null,
): TradePreview {
  const id = editId ?? Math.max(0, ...data.trades.map((t) => t.id)) + 1;
  const before = data.trades.filter((t) => t.id !== editId);
  const after = [...before, { ...input, id }];
  const b = run(before, input.date);
  const a = run(after, input.date);
  const ownOversold = a.oversold?.id === id;
  // Ist der Vorgang selbst nicht gedeckt, bleibt der Bestand wie vorher.
  const shown = ownOversold ? b.day : a.day;
  const quantityBefore = sumQuantity(b.day);
  const quantityAfter = ownOversold ? quantityBefore : sumQuantity(a.day);
  const available = input.depotId === null ? quantityBefore : sumQuantity(b.day.filter((l) => l.depotId === input.depotId || l.depotId === null));
  const shownQuantity = sumQuantity(shown);
  const shownCost = shown.reduce<number | null>((sum, l) => (sum === null || l.costCents === null ? null : sum + l.costCents), 0);
  const investPerShareMicro = shownQuantity === 0 || shownCost === null ? null : unitPrice(shownCost, shownQuantity);
  const cost = a.costs.get(id) ?? null;
  const gainCents = input.kind !== 'sell' || ownOversold || cost === null || input.amountCents === null ? null : input.amountCents - cost;
  return {
    quantityBefore,
    quantityAfter,
    availableQuantity: available,
    investPerShareMicro,
    gainCents,
    oversold: a.oversold === null ? null : { date: a.oversold.date, own: ownOversold },
  };
}
