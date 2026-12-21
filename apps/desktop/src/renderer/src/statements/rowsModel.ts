import type { BookingChoice, RowDecision, StatementPlan, StatementRow } from '@mosaix/core/statements';

// Entscheidungen je Zeilenschlüssel. Fehlender Eintrag = Vorgabe aus der Vorschau.
export type Decisions = Record<string, RowDecision>;

export interface EffectiveRow {
  booking: BookingChoice | null;
  partner: string | null;
  text: string;
  categoryId: number | null;
  open: boolean;
}

// Wirksamer Stand einer Zeile: Entscheidung vor Vorgabe. Ein vorhandener Schlüssel
// (auch mit null) zählt als getroffene Entscheidung.
export function effective(row: StatementRow, decision: RowDecision | undefined): EffectiveRow {
  const booking = decision?.booking !== undefined ? decision.booking : row.booking;
  const partner = decision?.partner !== undefined ? decision.partner : row.partner;
  const open = row.open.some((kind) => kind === 'booking'
    ? booking === null
    : partner === null && decision?.partner === undefined);
  return { booking, partner, text: decision?.text ?? row.text, categoryId: decision?.categoryId ?? null, open };
}

function allRows(plan: StatementPlan): StatementRow[] {
  return plan.statements.flatMap((statement) => statement.rows);
}

function findRow(plan: StatementPlan, key: string): StatementRow | undefined {
  return allRows(plan).find((row) => row.key === key);
}

// Gegenseite eines Paares, wie sie jetzt wirkt.
function partnerKey(plan: StatementPlan, decisions: Decisions, key: string): string | null {
  const row = findRow(plan, key);
  return row ? effective(row, decisions[key]).partner : null;
}

// Setzt nur die Partnerwahl einer Zeile; Schlüssel bleibt als Entscheidung erhalten.
function withPartner(decisions: Decisions, key: string, partner: string | null): Decisions {
  return { ...decisions, [key]: { ...decisions[key], partner } };
}

export function decide(plan: StatementPlan, decisions: Decisions, key: string, patch: RowDecision): Decisions {
  const row = findRow(plan, key);
  if (!row) return { ...decisions };
  let next: Decisions = { ...decisions, [key]: { ...decisions[key], ...patch } };

  if (patch.partner !== undefined) {
    const previous = partnerKey(plan, decisions, key);
    if (previous !== null && previous !== patch.partner && partnerKey(plan, decisions, previous) === key) {
      next = withPartner(next, previous, null);
    }
    next = withPartner(next, key, patch.partner);
    if (patch.partner !== null) {
      // Die gewählte Gegenseite löst ihren bisherigen Partner.
      const displaced = partnerKey(plan, next, patch.partner);
      if (displaced !== null && displaced !== key) next = withPartner(next, displaced, null);
      next = withPartner(next, patch.partner, key);
    }
  }

  if (patch.booking !== undefined && patch.booking !== 'skip' && typeof patch.booking === 'object') {
    // Eine Buchung gehört nur einer Zeile: andere Zeilen mit derselben fallen auf "Neu" zurück.
    const link = patch.booking.link;
    for (const other of allRows(plan)) {
      if (other.key === key) continue;
      const booking = effective(other, next[other.key]).booking;
      if (typeof booking === 'object' && booking !== null && booking.link === link) {
        next = { ...next, [other.key]: { ...next[other.key], booking: 'new' } };
      }
    }
  }

  if (patch.booking === 'skip') {
    // Überspringen löst das Paar.
    const partner = partnerKey(plan, next, key);
    if (partner !== null) next = withPartner(next, partner, null);
    next = withPartner(next, key, null);
  }

  return next;
}

// Andere Zeilen, die neu gebucht werden und dieselbe Gegenpartei haben (ohne Groß/Kleinschreibung).
export function sameParty(plan: StatementPlan, decisions: Decisions, key: string): string[] {
  const row = findRow(plan, key);
  if (!row) return [];
  const party = row.text.toLowerCase();
  return allRows(plan)
    .filter((other) => other.key !== key
      && other.text.toLowerCase() === party
      && effective(other, decisions[other.key]).booking === 'new')
    .map((other) => other.key);
}

// Übernimmt Text und Kategorie der Zeile auf gleiche Gegenparteien, die neu gebucht werden.
export function applyToSameParty(plan: StatementPlan, decisions: Decisions, key: string): Decisions {
  const row = findRow(plan, key);
  if (!row) return { ...decisions };
  const source = effective(row, decisions[key]);
  const next: Decisions = { ...decisions };
  for (const other of sameParty(plan, decisions, key)) {
    next[other] = { ...next[other], text: source.text, categoryId: source.categoryId };
  }
  return next;
}

export function openCount(plan: StatementPlan, decisions: Decisions): number {
  return allRows(plan).filter((row) => effective(row, decisions[row.key]).open).length;
}
