import type { Db } from '../db/database.ts';
import { uniqueMatches } from '../statements/match.ts';
import { dayGap, fingerprintOf } from './entries.ts';
import type { BookingPick, DocumentInput, EntryContext, ImportRow, PlannedEntry, PlannedRowLink } from './planTypes.ts';
import type { ExchangeDoc, TradeDoc } from './types.ts';

// Höchstens so viele Tage zwischen Buchungstag oder Wertstellung und dem Tag der Buchung.
const MAX_DAYS = 5;
const DAY_MS = 86_400_000;

const shift = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const normalizeIban = (iban: string | null | undefined): string | null => {
  const clean = (iban ?? '').replace(/\s+/g, '').toUpperCase();
  return clean === '' ? null : clean;
};

// Buchungen mit gleichem Betrag, ohne Festgeld und ohne schon verknüpfte Vorgänge, innerhalb des Fensters.
const bookingQuery = `
  SELECT t.id AS id, t.date AS date, t.text AS text
    FROM transactions t JOIN transaction_lines l ON l.transaction_id = t.id
   WHERE t.is_correction = 0
     AND t.date BETWEEN ? AND ?
     AND (? IS NULL OR t.account_id = ?)
     AND t.id NOT IN (SELECT transaction_id FROM deposit_links)
     AND NOT EXISTS (SELECT 1 FROM trades x WHERE x.transaction_id = t.id)
   GROUP BY t.id HAVING SUM(l.amount_cents) = ?
   ORDER BY t.id`;

// Gespeicherte Vorgänge ohne Buchung. Der Entwurf entscheidet, ob sie noch gelten.
const storedQuery = `
  SELECT id FROM trades
   WHERE transaction_id IS NULL AND kind IN ('buy', 'sell', 'dividend') AND amount_cents IS NOT NULL
   ORDER BY id`;

interface Candidate { key: string; pick: BookingPick; date: string; text: string; gap: number }

/** Buchungskonto des Depots, sonst des Bankkontos zur IBAN des Dokuments; null, wenn beides unbekannt ist. */
function accountOf(db: Db, depotId: number | null, iban: string | null): number | null {
  if (depotId !== null) {
    const row = db.prepare(
      'SELECT b.account_id AS accountId FROM depots d JOIN bank_accounts b ON b.id = d.bank_account_id WHERE d.id = ?',
    ).get(depotId) as { accountId: number | null } | undefined;
    if (row?.accountId != null) return row.accountId;
  }
  if (iban !== null) {
    const row = db.prepare('SELECT account_id AS accountId FROM bank_accounts WHERE iban = ?').get(iban) as
      { accountId: number | null } | undefined;
    if (row?.accountId != null) return row.accountId;
  }
  return null;
}

/** Zeile des Imports, die zur IBAN des Dokuments gehört, sonst zum Buchungskonto. */
const rowMatches = (row: ImportRow, account: number | null, iban: string | null): boolean =>
  iban !== null ? normalizeIban(row.iban) === iban : account === null || row.accountId === account;

/** Gesuchter Betrag: Kauf −, Verkauf und Dividende +, Umtausch −Steuer am Verkauf. Ohne Dokument oder Betrag null. */
function soughtOf(entry: PlannedEntry, document: TradeDoc | ExchangeDoc | undefined): number | null {
  if (document?.form === 'exchange') return document.taxCents > 0 ? -document.taxCents : null;
  if (document?.form !== 'trade' || entry.amountCents === null) return null;
  return document.kind === 'buy' ? -entry.amountCents : entry.amountCents;
}

/**
 * Verknüpft Abrechnungen und Umtausche mit Buchungen oder Zeilen des Imports und die Zeilen des Imports mit
 * gespeicherten Vorgängen. Füllt `entries[].booking`. Vorausgewählt wird nur, was in beide Richtungen eindeutig ist.
 */
export function planLinks(db: Db, ctx: EntryContext, entries: PlannedEntry[], input: DocumentInput): { rowLinks: PlannedRowLink[] } {
  const { decisions } = input;
  const documents = new Map<string, TradeDoc | ExchangeDoc>();
  for (const { document } of input.files) {
    if (document.form === 'trade' || document.form === 'exchange') documents.set(fingerprintOf(document), document);
  }
  const bookings = db.prepare(bookingQuery);

  // Schritt 1: Kandidaten je Abrechnung.
  const pending: { entry: PlannedEntry; candidates: Candidate[] }[] = [];
  for (const entry of entries) {
    const document = documents.get(entry.key);
    const sought = soughtOf(entry, document);
    const skipped = entry.choice?.as === 'skip' || (entry.choice?.as === 'fill' && ctx.draft.get(entry.choice.tradeId)?.transactionId != null);
    if (sought === null || skipped) {
      entry.booking = null;
      continue;
    }
    const iban = normalizeIban(document?.form === 'trade' ? document.iban : null);
    const account = accountOf(db, entry.depotId, iban);
    const lo = shift(entry.date < entry.valueDate ? entry.date : entry.valueDate, -MAX_DAYS);
    const hi = shift(entry.date > entry.valueDate ? entry.date : entry.valueDate, MAX_DAYS);
    const gapOf = (date: string): number => Math.min(dayGap(date, entry.date), dayGap(date, entry.valueDate));

    const found: Candidate[] = [];
    for (const b of bookings.all(lo, hi, account, account, sought) as { id: number; date: string; text: string }[]) {
      const gap = gapOf(b.date);
      if (gap <= MAX_DAYS) found.push({ key: `b:${b.id}`, pick: { id: b.id }, date: b.date, text: b.text, gap });
    }
    for (const row of input.rows) {
      if (row.cents !== sought || !rowMatches(row, account, iban)) continue;
      const gap = gapOf(row.date);
      if (gap <= MAX_DAYS) found.push({ key: `r:${row.key}`, pick: { row: row.key }, date: row.date, text: row.text, gap });
    }
    pending.push({ entry, candidates: found.sort((a, b) => a.gap - b.gap || a.key.localeCompare(b.key)) });
  }

  // Schritt 2: Vorauswahl. Entschiedene Buchungen gelten als vergeben und fallen aus den übrigen Kanten.
  const decided = new Set<string>();
  for (const { entry } of pending) {
    const pick = decisions.entries?.[entry.key]?.booking;
    if (pick) decided.add('row' in pick ? `r:${pick.row}` : `b:${pick.id}`);
  }
  const edges = new Map<string, string[]>();
  const link = (a: string, b: string): void => {
    edges.set(a, [...new Set([...(edges.get(a) ?? []), b])]);
    edges.set(b, [...new Set([...(edges.get(b) ?? []), a])]);
  };
  const byKey = new Map<string, Candidate>();
  for (const { entry, candidates } of pending) {
    if (decisions.entries?.[entry.key]?.booking !== undefined) continue;
    for (const c of candidates) {
      if (decided.has(c.key)) continue;
      byKey.set(c.key, c);
      link(`e:${entry.key}`, c.key);
    }
  }
  const matches = uniqueMatches(edges);

  // Eine ausdrücklich gewählte Buchung zählt nur, wenn sie in den Kandidaten steht und noch keine Zeile belegt.
  const keyOf = (pick: BookingPick): string => ('row' in pick ? `r:${pick.row}` : `b:${pick.id}`);
  const usedPicks = new Set<string>();
  for (const { entry, candidates } of pending) {
    const explicit = decisions.entries?.[entry.key]?.booking;
    let picked: BookingPick | null = null;
    if (explicit !== undefined) {
      if (explicit !== null && candidates.some((c) => c.key === keyOf(explicit)) && !usedPicks.has(keyOf(explicit))) {
        picked = explicit;
      }
    } else {
      const auto = matches.get(`e:${entry.key}`);
      picked = auto !== undefined ? (byKey.get(auto)?.pick ?? null) : null;
    }
    if (picked) usedPicks.add(keyOf(picked));
    entry.booking = {
      candidates: candidates.map(({ pick, date, text }) => ({ pick, date, text })),
      picked,
    };
  }

  // Schritt 3: Zeilen des Imports, die kein Dokument beansprucht, gegen gespeicherte Vorgänge ohne Buchung.
  // Kandidaten einer Abrechnung zählen ebenso als beansprucht, auch wenn keine von ihnen vorausgewählt ist.
  const claimed = new Set<string>();
  for (const entry of entries) {
    for (const candidate of entry.booking?.candidates ?? []) {
      if ('row' in candidate.pick) claimed.add(candidate.pick.row);
    }
    const picked = entry.booking?.picked;
    if (picked && 'row' in picked) claimed.add(picked.row);
  }
  const rowEdges = new Map<string, string[]>();
  const rowLink = (a: string, b: string): void => {
    rowEdges.set(a, [...new Set([...(rowEdges.get(a) ?? []), b])]);
    rowEdges.set(b, [...new Set([...(rowEdges.get(b) ?? []), a])]);
  };
  const trades = new Map<number, { account: number | null; kind: 'buy' | 'sell' | 'dividend'; name: string; day: string; sought: number }>();
  for (const { id } of db.prepare(storedQuery).all() as { id: number }[]) {
    const current = ctx.draft.get(id);
    if (current === null || current.transactionId !== null || ctx.used.has(id)) continue;
    if (current.kind !== 'buy' && current.kind !== 'sell' && current.kind !== 'dividend') continue;
    if (current.amountCents === null) continue;
    const origin = ctx.draft.memory.origins.find((o) => o.tradeId === id && o.valueDate !== null);
    const day = origin?.valueDate ?? current.date;
    const sought = current.kind === 'buy' ? -current.amountCents : current.amountCents;
    trades.set(id, {
      account: accountOf(db, current.depotId, null), kind: current.kind, day, sought,
      name: ctx.draft.securityRef(current.securityId).name,
    });
  }
  for (const row of input.rows) {
    if (claimed.has(row.key)) continue;
    for (const [id, trade] of trades) {
      if (trade.sought !== row.cents) continue;
      if (!rowMatches(row, trade.account, null)) continue;
      if (dayGap(row.date, trade.day) > MAX_DAYS) continue;
      rowLink(`r:${row.key}`, `t:${id}`);
    }
  }
  const rowMatch = uniqueMatches(rowEdges);

  const rowLinks: PlannedRowLink[] = [];
  for (const row of input.rows) {
    const tradeKey = rowMatch.get(`r:${row.key}`);
    if (claimed.has(row.key) || tradeKey === undefined) continue;
    const tradeId = Number(tradeKey.slice(2));
    const trade = trades.get(tradeId);
    if (!trade) continue;
    rowLinks.push({
      row: row.key, tradeId, kind: trade.kind, securityName: trade.name, linked: decisions.rowLinks?.[row.key] !== false,
    });
  }
  return { rowLinks };
}
