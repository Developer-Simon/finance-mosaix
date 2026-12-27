import type { Db } from '../db/database';
import { InvalidDepositError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import type { LedgerOp } from '../ledger/types';
import { addDays, creditsOf, maturityOf, monthOf, standAt } from './calc';
import { assertTerms, getDeposit, nextDepositId } from './store';
import type { DepositData, DepositRole, DepositTerms } from './types';

export interface SplitPart { name: string; terms: DepositTerms }
export interface SplitInput { month: string; parts: SplitPart[]; keepRest: boolean }
export interface SplitBooking { transactionId: number; role: DepositRole; date: string; text: string; cents: number; shares: number[] }   // shares: je Teil, bei keepRest zuletzt der Rest; 0 = nicht verknüpfen
export interface SplitPreview { standCents: number; partsCents: number; restCents: number; deviations: { month: string; oldCents: number; newCents: number }[]; bookings: SplitBooking[] }

/** Ein Ziel der Verteilung: ein Teil oder der Rest. */
interface Slot { index: number; rest: boolean; principal: number; weight: number; start: string | null; maturity: string | null }

interface Plan {
  old: DepositData;
  partData: DepositData[];
  closes: (string | null)[];
  keepRest: boolean;
  standCents: number;
  partsCents: number;
  restCents: number;
  /** Stände des Rests je Monat; nur bei keepRest. */
  restStands: Map<string, number>;
  deviations: SplitPreview['deviations'];
  slots: Slot[];
  bookings: { transactionId: number; role: DepositRole; date: string; text: string; cents: number }[];
}

const sum = (values: number[]): number => values.reduce((acc, v) => acc + v, 0);

/** Anteil am Betrag nach Gewicht, kaufmännisch gerundet; das Vorzeichen des Betrags bleibt. */
function roundShare(amount: number, weight: number, total: number): number {
  const magnitude = (BigInt(Math.abs(amount)) * BigInt(weight) * 2n + BigInt(total)) / (BigInt(total) * 2n);
  return Math.sign(amount) * Number(magnitude);
}

/** Vorschlag, wie eine Buchung auf Teile und Rest verteilt wird; 0 heißt nicht verknüpfen. */
function suggestShares(slots: Slot[], role: DepositRole, date: string, amount: number): number[] {
  const shares = slots.map(() => 0);
  const sign = Math.sign(amount);
  const parts = slots.filter((s) => !s.rest);
  const started = parts.filter((s) => s.start !== null && s.start <= date);
  if (role === 'open') {
    // Passt der Betrag genau zu einem Teil, bekommt er ihn ganz.
    const exact = started.find((s) => s.principal === Math.abs(amount));
    if (exact) {
      shares[exact.index] = amount;
      return shares;
    }
    let left = Math.abs(amount);
    for (const slot of started) {
      if (slot.principal <= left) {
        shares[slot.index] = sign * slot.principal;
        left -= slot.principal;
      }
    }
    // Der Rest des offenen Betrags geht an den Rest, sonst an den letzten Teil.
    const target = slots.find((s) => s.rest) ?? started.at(-1) ?? slots[slots.length - 1]!;
    shares[target.index] = (shares[target.index] ?? 0) + sign * left;
    return shares;
  }
  const generic = slots.filter((s) => s.rest || (s.start !== null && s.start <= date));
  let eligible = generic;
  if (role === 'repayment') {
    const due = parts.filter((s) => s.maturity !== null && s.maturity <= addDays(date, 5));
    if (due.length > 0) eligible = due;
  }
  const total = sum(eligible.map((s) => s.weight));
  if (eligible.length === 0 || total === 0) return shares;
  let assigned = 0;
  eligible.forEach((slot, i) => {
    const share = i === eligible.length - 1 ? amount - assigned : roundShare(amount, slot.weight, total);
    shares[slot.index] = share;
    assigned += share;
  });
  return shares;
}

/** Prüft die Eingabe und rechnet Stände, Abweichungen und Buchungsvorschläge; schreibt nichts. */
function planSplit(db: Db, depositId: number, input: SplitInput): Plan {
  const old = getDeposit(db, depositId);
  if (old.deposit.terms?.saving !== undefined) throw new InvalidDepositError('A savings plan cannot be split.');
  for (const part of input.parts) {
    if (part.terms.saving !== undefined) throw new InvalidDepositError('A savings plan cannot be split.');
    assertTerms(part.terms);
  }

  // Teile erben den Schlusstag des alten Festgelds, sofern er nicht vor ihrem Beginn liegt.
  const oldClose = old.deposit.closedOn;
  const closes = input.parts.map((p) => (oldClose !== null && oldClose >= p.terms.start ? oldClose : null));
  const partData: DepositData[] = input.parts.map((p, i) => ({
    deposit: { id: 0, name: p.name, terms: p.terms, closedOn: closes[i]!, sortOrder: 0 }, stands: [], links: [],
  }));
  const standCents = standAt(old, input.month).cents;
  const partsCents = sum(partData.map((d) => standAt(d, input.month).cents));
  const restCents = standCents - partsCents;
  // Ein Rest entsteht nur, wenn er gewollt ist und Geld übrig bleibt; ein negativer Rest zeigt sich als Abweichung.
  const keepRest = input.keepRest && restCents > 0;

  const partsAt = (month: string): number => sum(partData.map((d) => standAt(d, month).cents));
  const restAt = (month: string): number => Math.max(0, standAt(old, month).cents - partsAt(month));
  const realMonths = old.stands.filter((s) => s.value !== null).map((s) => s.month);
  const restMonths = new Set(realMonths);
  if (old.deposit.terms) restMonths.add(monthOf(old.deposit.terms.start));
  const restStands = new Map<string, number>();
  if (keepRest) for (const month of [...restMonths].sort()) restStands.set(month, restAt(month));

  const deviations: SplitPreview['deviations'] = [];
  for (const month of [...new Set(realMonths)].sort()) {
    const oldCents = standAt(old, month).cents;
    const newCents = partsAt(month) + (keepRest ? restAt(month) : 0);
    if (newCents !== oldCents) deviations.push({ month, oldCents, newCents });
  }

  const slots: Slot[] = input.parts.map((p, index) => {
    const credits = p.terms.saving === undefined ? creditsOf(p.terms) : [];
    return {
      index, rest: false, principal: p.terms.principalCents,
      weight: p.terms.principalCents + sum(credits.map((c) => c.cents)),
      start: p.terms.start, maturity: maturityOf(p.terms),
    };
  });
  if (keepRest) slots.push({ index: input.parts.length, rest: true, principal: restCents, weight: restCents, start: null, maturity: null });

  const bookings = old.links.map((l) => ({
    transactionId: l.transactionId, role: l.role, date: l.date,
    text: (db.prepare('SELECT text FROM transactions WHERE id = ?').get(l.transactionId) as { text: string }).text,
    cents: l.cents,
  }));
  return { old, partData, closes, keepRest, standCents, partsCents, restCents, restStands, deviations, slots, bookings };
}

export function previewSplit(db: Db, depositId: number, input: SplitInput): SplitPreview {
  const plan = planSplit(db, depositId, input);
  return {
    standCents: plan.standCents,
    partsCents: plan.partsCents,
    restCents: plan.restCents,
    deviations: plan.deviations,
    bookings: plan.bookings.map((b) => ({ ...b, shares: suggestShares(plan.slots, b.role, b.date, b.cents) })),
  };
}

/** Gibt die Ids der Teile zurück, bei keepRest zuletzt die des Rests. shares: Buchungs-Id → Teilbeträge; fehlt sie, gilt der Vorschlag. */
export function splitDeposit(db: Db, history: LedgerHistory, depositId: number, input: SplitInput & { shares?: Record<string, number[]> }): number[] {
  const plan = planSplit(db, depositId, input);
  const { old } = plan;
  // Alles lesen, bevor der Batch das alte Festgeld löscht; die Löschung entfernt Verknüpfungen und Aliase.
  if (input.keepRest !== (plan.restCents > 0)) throw new InvalidDepositError('The rest does not match the split.');
  if (input.parts.length + (plan.keepRest ? 1 : 0) < 2) throw new InvalidDepositError('A split needs at least two deposits.');
  // Je Excel-Name die Geschwister (andere Festgelder desselben Namens), ohne das alte Festgeld.
  const names = new Map<string, { name: string; siblings: number[] }>();
  for (const raw of [old.deposit.name, ...(db.prepare('SELECT source_name FROM deposit_aliases WHERE deposit_id = ?')
    .all(depositId) as { source_name: string }[]).map((r) => r.source_name)]) {
    const name = raw.trim();
    if (names.has(name.toLowerCase())) continue;
    const siblings = (db.prepare('SELECT deposit_id FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE AND deposit_id <> ? ORDER BY deposit_id')
      .all(name, depositId) as { deposit_id: number }[]).map((r) => r.deposit_id);
    names.set(name.toLowerCase(), { name, siblings });
  }
  const firstId = nextDepositId(db);
  const ids = input.parts.map((_, i) => firstId + i);
  const restId = firstId + input.parts.length;
  if (plan.keepRest) ids.push(restId);

  const ops: LedgerOp[] = [{ type: 'deleteDeposit', depositId }];
  input.parts.forEach((part, i) => {
    ops.push({ type: 'saveDeposit', depositId: ids[i]!, name: part.name, terms: part.terms, closedOn: plan.closes[i]! });
  });
  if (plan.keepRest) ops.push({ type: 'saveDeposit', depositId: restId, name: old.deposit.name, terms: null, closedOn: old.deposit.closedOn });
  for (const [month, cents] of plan.restStands) {
    ops.push({ type: 'setDepositStand', depositId: restId, month, value: { cents, expression: null }, source: 'manual' });
  }
  for (const { name, siblings } of names.values()) ops.push({ type: 'setDepositAliases', name, depositIds: [...siblings, ...ids] });
  // Die Summenstände gehören dem Namen; nur ein Name ohne Geschwister bekommt die Werte des alten Festgelds.
  for (const { name, siblings } of names.values()) {
    if (siblings.length > 0) continue;
    for (const stand of old.stands) {
      if (stand.excel) ops.push({ type: 'setDepositSumStand', name, month: stand.month, excel: stand.excel });
    }
  }
  for (const booking of plan.bookings) {
    const proposed = suggestShares(plan.slots, booking.role, booking.date, booking.cents);
    const shares = input.shares?.[String(booking.transactionId)] ?? proposed;
    if (shares.length !== plan.slots.length) throw new InvalidDepositError('The shares are invalid.');
    shares.forEach((cents, i) => {
      if (cents !== 0) ops.push({ type: 'linkDeposit', depositId: ids[i]!, transactionId: booking.transactionId, role: booking.role, cents });
    });
  }
  history.apply(ops);
  return ids;
}
