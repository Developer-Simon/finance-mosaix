import type { Db } from '../db/database';
import { combineCheck } from '../ledger/combineActions';
import { duplicateCheck, mergeDuplicate } from '../ledger/duplicateActions';
import type { DuplicateBlock } from '../ledger/duplicates';
import { LedgerHistory } from '../ledger/history';
import type { TransactionInput } from '../ledger/types';
import type { Anonymizer, TokenValue } from './anonymizer';
import { caseDiff, type BalanceCase, type CaseBooking, type CaseSource } from './balanceCase';

export type FixKind = 'duplicate' | 'edit' | 'separate' | 'missing';
export type FixReason = 'unknown_ref' | 'wrong_refs' | 'invalid_reason' | 'not_possible';

const KINDS: readonly FixKind[] = ['duplicate', 'edit', 'separate', 'missing'];
const FIELDS = ['amount', 'date', 'account'] as const;
const MAX_FIXES = 10;
const MAX_REASON = 200;
// Steuerzeichen und die Unicode-Zeilentrenner.
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

export interface FixBooking { id: number; date: string; cents: number; text: string; accountId: number; accountName: string; source: CaseBooking['source'] }

export interface BalanceFix {
  kind: FixKind;
  field: 'amount' | 'date' | 'account' | null;
  reason: string;
  values: Record<string, TokenValue>;
  bookings: FixBooking[];
  missing: { sourceId: number; accountId: number; date: string; cents: number; name: string; accountName: string } | null;
  block: DuplicateBlock | null;
  beforeCents: number;
  afterCents: number | null;
}

/** Ein Eintrag des Sprachmodells nach der Formprüfung. */
interface Entry { kind: FixKind; refs: string[]; field: BalanceFix['field']; reason: string | undefined }

/** Ziel eines Kürzels im laufenden Fall. */
type Target = { type: 'booking'; booking: CaseBooking } | { type: 'source'; source: CaseSource };

const ROLLBACK = Symbol('rollback');

/**
 * Führt change probeweise aus und liefert die Differenz danach. Die Datenbank bleibt unverändert.
 * Excel-Anfangsbestände können eine Korrektur ausgleichen, deshalb wird nie abgezogen, sondern ausgeführt.
 */
function diffAfter(db: Db, c: BalanceCase, change: (history: LedgerHistory) => void): number | null {
  let after: number | null = null;
  try {
    db.transaction(() => {
      change(new LedgerHistory(db));
      after = caseDiff(db, c.month, c.accountId);
      throw ROLLBACK;
    })();
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  return after;
}

/** Formprüfung der Eingabe. Null bei falscher Form; die Regeln je Eintrag folgen danach. */
function parseEntries(input: unknown): Entry[] | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const list = (input as { fixes?: unknown }).fixes;
  if (!Array.isArray(list) || list.length > MAX_FIXES) return null;
  const entries: Entry[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const e = item as Record<string, unknown>;
    if (!KINDS.includes(e.kind as FixKind)) return null;
    if (!Array.isArray(e.refs) || !e.refs.every((r) => typeof r === 'string')) return null;
    if (e.field !== undefined && !FIELDS.includes(e.field as (typeof FIELDS)[number])) return null;
    if (e.kind === 'edit' && e.field === undefined) return null;
    if (e.reason !== undefined && typeof e.reason !== 'string') return null;
    entries.push({
      kind: e.kind as FixKind,
      refs: e.refs as string[],
      field: (e.field as BalanceFix['field']) ?? null,
      reason: e.reason as string | undefined,
    });
  }
  return entries;
}

/** Ob die Art und die Zahl der Kürzel zum Vorschlag passen. */
function shapeOk(kind: FixKind, targets: Target[]): boolean {
  if (kind === 'duplicate') {
    return targets.length === 2 && targets.every((t) => t.type === 'booking') && targets[0] !== targets[1];
  }
  if (kind === 'missing') return targets.length === 1 && targets[0]!.type === 'source';
  return targets.length === 1 && targets[0]!.type === 'booking';
}

/** Die Buchung, wie sie der Vorschlag braucht. */
const fixBooking = (b: CaseBooking): FixBooking => ({
  id: b.id, date: b.date, cents: b.cents, text: b.text, accountId: b.accountId, accountName: b.accountName, source: b.source,
});

/** Wahr, wenn eine Buchung seit der Auswahl gelöscht oder in Datum, Betrag oder Konto geändert ist. Der Text zählt nicht. */
function bookingStale(db: Db, b: FixBooking): boolean {
  const row = db.prepare(
    `SELECT t.date AS date, t.account_id AS accountId,
            (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) AS cents
       FROM transactions t WHERE t.id = ?`,
  ).get(b.id) as { date: string; accountId: number; cents: number } | undefined;
  return !row || row.date !== b.date || row.cents !== b.cents || row.accountId !== b.accountId;
}

/** Wahr, wenn ein Umsatz seit der Auswahl gebucht, gelöscht oder in Datum oder Betrag geändert ist. */
function sourceStale(db: Db, m: NonNullable<BalanceFix['missing']>): boolean {
  const row = db.prepare(
    'SELECT booking_date AS date, amount_cents AS cents, transaction_id AS txId FROM statement_sources WHERE id = ?',
  ).get(m.sourceId) as { date: string; cents: number; txId: number | null } | undefined;
  return !row || row.txId !== null || row.date !== m.date || row.cents !== m.cents;
}

/**
 * Prüft die Vorschläge des Sprachmodells je Eintrag und berechnet die Wirkung. Die Antwort trägt nur
 * Position, Annahme und Grund. Gültig sind nur Kürzel des laufenden Falls.
 */
export function suggestBalanceFixes(db: Db, c: BalanceCase, names: Anonymizer, input: unknown):
  { payload: string; fixes: BalanceFix[] } | null {
  const entries = parseEntries(input);
  if (entries === null) return null;

  // Kürzel des Falls, mit denselben Aufrufen wie balanceCasePayload.
  const targets = new Map<string, Target>();
  for (const b of c.bookings) {
    targets.set(names.booking({ id: b.id, date: b.date, cents: b.cents, name: b.counterparty ?? b.text }), { type: 'booking', booking: b });
  }
  for (const u of c.unbooked) {
    targets.set(names.source({ id: u.id, date: u.date, cents: u.cents, name: u.name }), { type: 'source', source: u });
  }

  const fixes: BalanceFix[] = [];
  const results: { position: number; accepted: boolean; reason?: FixReason }[] = [];

  entries.forEach((entry, position) => {
    const reject = (reason: FixReason) => results.push({ position, accepted: false, reason });
    const resolved = entry.refs.map((ref) => targets.get(ref));
    if (resolved.some((t) => t === undefined)) return reject('unknown_ref');
    const found = resolved as Target[];
    if (!shapeOk(entry.kind, found)) return reject('wrong_refs');
    // Ziele, die seit dem Laden des Falls geändert wurden, lehnen nur diesen Eintrag ab, vor allen anderen Prüfungen.
    const stale = found.some((t) => (t.type === 'booking'
      ? bookingStale(db, fixBooking(t.booking))
      : sourceStale(db, { sourceId: t.source.id, accountId: t.source.accountId, date: t.source.date, cents: t.source.cents, name: t.source.name, accountName: t.source.accountName })));
    if (stale) return reject('not_possible');
    if (entry.reason !== undefined && ([...entry.reason].length > MAX_REASON || CONTROL.test(entry.reason))) {
      return reject('invalid_reason');
    }
    if (entry.kind === 'separate' && combineCheck(db, [(found[0] as { booking: CaseBooking }).booking.id]).separate !== 'ready') {
      return reject('not_possible');
    }

    const reason = entry.reason ?? '';
    const base = { kind: entry.kind, field: entry.field, reason, values: names.resolve(reason), beforeCents: c.diffCents };
    results.push({ position, accepted: true });

    if (entry.kind === 'duplicate') {
      const bookings = found.map((t) => (t as { booking: CaseBooking }).booking);
      const ids = bookings.map((b) => b.id);
      const check = duplicateCheck(db, ids);
      const afterCents = check.block === null
        ? diffAfter(db, c, (history) => { mergeDuplicate(db, history, ids, check.preset); })
        : null;
      fixes.push({ ...base, bookings: bookings.map(fixBooking), missing: null, block: check.block, afterCents });
      return;
    }
    if (entry.kind === 'missing') {
      const source = (found[0] as { source: CaseSource }).source;
      const input: TransactionInput = {
        date: source.date, accountId: source.accountId, text: source.name, lines: [{ categoryId: null, amountCents: source.cents }],
      };
      const afterCents = diffAfter(db, c, (history) => { history.apply([{ type: 'create', input }]); });
      fixes.push({
        ...base, bookings: [], block: null, afterCents,
        missing: {
          sourceId: source.id, accountId: source.accountId, date: source.date, cents: source.cents,
          name: source.name, accountName: source.accountName,
        },
      });
      return;
    }
    const bookings = found.map((t) => (t as { booking: CaseBooking }).booking);
    fixes.push({ ...base, bookings: bookings.map(fixBooking), missing: null, block: null, afterCents: null });
  });

  return { payload: JSON.stringify({ results }), fixes };
}

/** Wahr, wenn sich ein Umsatz oder eine Buchung des Vorschlags seit dem Vorschlag geändert hat oder fehlt. Der Text zählt nicht. */
export function fixIsStale(db: Db, fix: BalanceFix): boolean {
  if (fix.bookings.some((b) => bookingStale(db, b))) return true;
  return fix.missing !== null && sourceStale(db, fix.missing);
}
