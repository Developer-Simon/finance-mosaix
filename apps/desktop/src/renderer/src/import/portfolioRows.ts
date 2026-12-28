import type { OpeningMove, PortfolioAction, PortfolioReview, PriceRow, QuantityRow } from '../api/imports';

/** Zeile mit Entscheidung: Schlüssel, Vorgabe und erlaubte Aktionen. */
export type DecidableRow = { key: string; defaultAction: PortfolioAction | null; allowed: PortfolioAction[] };

/** Entscheidung, sonst Vorgabe. Spiegelt actionOf aus dem Core, das hier nicht exportiert ist. */
export function decidedOf(row: DecidableRow, decisions: Record<string, PortfolioAction>): PortfolioAction | null {
  const wanted = decisions[row.key];
  return wanted !== undefined && row.allowed.includes(wanted) ? wanted : row.defaultAction;
}

/** Offen ist eine Zeile ohne Entscheidung und ohne Vorgabe. */
export function isOpen(row: QuantityRow | PriceRow | OpeningMove, decisions: Record<string, PortfolioAction>): boolean {
  const decidable: DecidableRow = 'defaultAction' in row
    ? row
    : { key: row.key, defaultAction: null, allowed: row.allowed };
  return decidedOf(decidable, decisions) === null;
}

/** Zahl der offenen Entscheidungen: Stückzahlen, Kurskonflikte und Anfangsbestände. */
export function openCount(review: PortfolioReview, decisions: Record<string, PortfolioAction>): number {
  let open = 0;
  for (const position of review.positions) {
    if (position.openingMove && isOpen(position.openingMove, decisions)) open += 1;
    for (const row of position.quantities) if (isOpen(row, decisions)) open += 1;
    for (const row of position.prices) if (row.status === 'conflict' && isOpen(row, decisions)) open += 1;
  }
  return open;
}

/** Dieselbe Buchung als Entscheidung oder Vorgabe in zwei Stückzahl-Zeilen blockiert den nächsten Schritt. */
export function duplicateBooking(review: PortfolioReview, decisions: Record<string, PortfolioAction>): boolean {
  const seen = new Set<string>();
  for (const position of review.positions) {
    for (const row of position.quantities) {
      const decided = decidedOf(row, decisions);
      if (decided === null || !decided.startsWith('booking:')) continue;
      if (seen.has(decided)) return true;
      seen.add(decided);
    }
  }
  return false;
}

/**
 * Sammelaktion über alle Positionen. Zeilen mit Hinweis (left, bridge, maybe_sold) und Kurse bleiben unberührt.
 * estimate: ohne Beleg schätzen, bei genau einem vorausgewählten Beleg diesen nehmen, sonst unberührt.
 * leave: alle Zeilen, die Lassen erlauben.
 */
export function bulkPortfolio(review: PortfolioReview, action: 'estimate' | 'leave'): Record<string, PortfolioAction> {
  const result: Record<string, PortfolioAction> = {};
  for (const position of review.positions) {
    for (const row of position.quantities) {
      if (row.note !== null) continue;
      if (action === 'leave') {
        if (row.allowed.includes('leave')) result[row.key] = 'leave';
        continue;
      }
      if (row.evidence.length === 0) {
        if (row.allowed.includes('estimate')) result[row.key] = 'estimate';
      } else if (row.evidence.length === 1 && row.defaultAction !== null && row.defaultAction.startsWith('booking:')) {
        result[row.key] = row.defaultAction;
      }
    }
  }
  return result;
}
