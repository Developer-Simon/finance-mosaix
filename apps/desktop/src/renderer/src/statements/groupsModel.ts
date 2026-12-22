import type { BookingCandidate, BookingChoice, RowDecision, StatementGroup, StatementPlan, StatementRow } from '@mosaix/core/statements';
import { effective, type Decisions } from './rowsModel';

// Gruppe in der Prüfung: mehrere Zeilen, die als eine Buchung gelten.
export interface DraftGroup { id: string; keys: string[]; text: string; booking: BookingChoice | null; candidates: BookingCandidate[] }

const TEXT_LIMIT = 200;

function allRows(plan: StatementPlan): StatementRow[] {
  return plan.statements.flatMap((statement) => statement.rows);
}

function findRow(plan: StatementPlan, key: string): StatementRow | undefined {
  return allRows(plan).find((row) => row.key === key);
}

// Auswählbar ist nur eine wirksam neue Zeile ohne Übertrag und ohne offene Frage.
export function canSelect(row: StatementRow, decision: RowDecision | undefined): boolean {
  const eff = effective(row, decision);
  return eff.booking === 'new' && !eff.transfer && !eff.open;
}

// Eine Gruppe aus den Schlüsseln. Kandidaten aus `taken` entfallen; genau einer verknüpft,
// mehrere bleiben offen, keiner ergibt „Neu“.
export function makeGroup(
  plan: StatementPlan,
  decisions: Decisions,
  keys: string[],
  candidates: BookingCandidate[],
  taken: ReadonlySet<number>,
  text?: string,
): DraftGroup {
  const sorted = [...keys].sort();
  const open = candidates.filter((candidate) => !taken.has(candidate.transactionId));
  const booking: BookingChoice | null = open.length === 1
    ? { link: open[0]!.transactionId }
    : open.length > 1 ? null : 'new';

  // Der Text der größten Zeile (nach Betrag) ist Vorgabe, sofern kein Text übergeben wird.
  let largest: StatementRow | undefined;
  for (const key of keys) {
    const row = findRow(plan, key);
    if (row && (!largest || Math.abs(row.cents) > Math.abs(largest.cents))) largest = row;
  }
  const source = text ?? (largest ? effective(largest, decisions[largest.key]).text : '');

  return {
    id: sorted.join('\n'),
    keys: sorted,
    text: source.slice(0, TEXT_LIMIT),
    booking,
    candidates: open,
  };
}

// Summe der Beträge aller Zeilen einer Gruppe.
export function groupSum(plan: StatementPlan, group: DraftGroup): number {
  return group.keys.reduce((sum, key) => sum + (findRow(plan, key)?.cents ?? 0), 0);
}

// Anzahl verschiedener Kategorien; eine Zeile ohne Kategorie zählt als eine.
export function groupParts(plan: StatementPlan, decisions: Decisions, group: DraftGroup): number {
  const categories = new Set<number | null>();
  for (const key of group.keys) {
    const row = findRow(plan, key);
    if (row) categories.add(effective(row, decisions[key]).categoryId ?? null);
  }
  return categories.size;
}

export function groupOf(groups: readonly DraftGroup[], key: string): DraftGroup | undefined {
  return groups.find((group) => group.keys.includes(key));
}

// Gruppen ohne Buchungswahl.
export function openGroups(groups: readonly DraftGroup[]): number {
  return groups.filter((group) => group.booking === null).length;
}

// Übergibt nur entschiedene Gruppen; eine offene Gruppe ist ein Fehler.
export function toCommitGroups(groups: readonly DraftGroup[]): StatementGroup[] {
  return groups.map((group) => {
    // Gruppen werden nur mit „Neu“ oder einer Verknüpfung angelegt; alles andere ist ein Fehler.
    if (group.booking === null || group.booking === 'skip') throw new Error('A group without a booking choice cannot be committed.');
    return { keys: [...group.keys], text: group.text, booking: group.booking };
  });
}
