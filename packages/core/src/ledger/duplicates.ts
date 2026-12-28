import type { Transaction } from './types';

export type SideIndex = 0 | 1;
export type DuplicateBlock = 'correction' | 'transfer_pair' | 'linked' | 'linked_deposit' | 'deposit';
export interface DuplicateChoice { date: SideIndex; account: SideIndex; amount: SideIndex; text: SideIndex; category: SideIndex }
export interface DuplicateFacts {
  tx: Transaction; statement: boolean; correction: boolean;
  linked: boolean;                                       // eigene oder fremde Teilzeile verknüpft
  deposits: { depositId: number; cents: number | null }[]; // null = ganze Buchung
  partners: number[];                                    // Buchungen auf der anderen Seite eines Übertrags
}
export type DuplicatePair = readonly [DuplicateFacts, DuplicateFacts];
export interface DuplicateFixed { side: SideIndex; reason: 'linked' | 'deposit' }

const total = (tx: Transaction): number => tx.lines.reduce((sum, l) => sum + l.amountCents, 0);
export function isSplit(tx: Transaction): boolean { return tx.totalCents !== null || tx.lines.length > 1; }

/** Seite, auf die die Bedingung als einzige zutrifft, sonst null. */
function only(pair: DuplicatePair, test: (f: DuplicateFacts) => boolean): SideIndex | null {
  const [a, b] = [test(pair[0]), test(pair[1])];
  return a === b ? null : a ? 0 : 1;
}
const key = (f: DuplicateFacts) =>
  f.deposits.map((d) => `${d.depositId}:${d.cents ?? 'whole'}`).sort().join('|');

export function duplicateBlock(pair: DuplicatePair): DuplicateBlock | null {
  const [a, b] = pair;
  if (a.correction || b.correction) return 'correction';
  if (a.partners.includes(b.tx.id) || b.partners.includes(a.tx.id)) return 'transfer_pair';
  if (a.linked && b.linked) return 'linked';
  if ((a.linked && b.deposits.length > 0) || (b.linked && a.deposits.length > 0)) return 'linked_deposit';
  if (a.deposits.length > 0 && b.deposits.length > 0 && key(a) !== key(b)) return 'deposit';
  return null;
}

export function duplicateFixed(pair: DuplicatePair): DuplicateFixed | null {
  const linked = pair.findIndex((f) => f.linked);
  if (linked >= 0) return { side: linked as SideIndex, reason: 'linked' };
  const shared = pair.findIndex((f) => f.deposits.some((d) => d.cents !== null));
  return shared >= 0 ? { side: shared as SideIndex, reason: 'deposit' } : null;
}

export function duplicateSurvivor(pair: DuplicatePair): SideIndex {
  return duplicateFixed(pair)?.side
    ?? only(pair, (f) => f.deposits.length > 0)
    ?? only(pair, (f) => f.tx.excelNr !== null)
    ?? (pair[0].tx.id < pair[1].tx.id ? 0 : 1);
}

export function duplicatePreset(pair: DuplicatePair): DuplicateChoice {
  const statement = only(pair, (f) => f.statement);
  // Gleiche Art: die angeklickte Buchung; ohne Auszug gewinnt Excel gegen Handeingabe.
  const same = pair[0].statement ? 0 : only(pair, (f) => f.tx.excelNr !== null) ?? 0;
  const facts: SideIndex = statement ?? same;
  const words: SideIndex = statement === null ? same : statement === 0 ? 1 : 0;
  let amount = facts;
  let category = words;
  const fixed = duplicateFixed(pair);
  if (fixed !== null) {
    amount = category = fixed.side;
  } else if (pair.some((f) => isSplit(f.tx))) {
    if (total(pair[0].tx) === total(pair[1].tx)) amount = only(pair, (f) => isSplit(f.tx)) ?? amount;
    category = amount;
  } else if (pair[words].tx.lines[0]!.categoryId === null) {
    const other: SideIndex = words === 0 ? 1 : 0;
    if (pair[other].tx.lines[0]!.categoryId !== null) category = other;
  }
  return { date: facts, account: facts, amount, text: words, category };
}

/** Betrag und Kategorie gehören zusammen, sobald eine Buchung aufgeteilt ist; feste Werte sind nicht wählbar. */
export function choiceAllowed(pair: DuplicatePair, choice: DuplicateChoice): boolean {
  if (pair.some((f) => isSplit(f.tx)) && choice.amount !== choice.category) return false;
  const fixed = duplicateFixed(pair);
  return fixed === null || (choice.amount === fixed.side && choice.category === fixed.side);
}
