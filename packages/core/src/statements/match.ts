import type { Db } from '../db/database';
import { sumTerms } from '../ledger/combine.ts';
import type { BookingCandidate, PartnerCandidate, PlannedStatement, StatementRow } from './plan.ts';

// IBAN ohne Leerzeichen und in Großbuchstaben; ohne Prüfung, damit eine fehlerhafte Angabe nicht den Auszug abbricht.
const cleanIban = (iban: string | null | undefined): string | null => {
  const clean = (iban ?? '').replace(/\s+/g, '').toUpperCase();
  return clean === '' ? null : clean;
};

// Höchstens so viele Tage zwischen den Buchungstagen zweier Seiten eines Übertrags.
const TRANSFER_MAX_DAYS = 5;

/**
 * Paare aus einer Kantenliste (links → rechts). Ein Paar gilt nur, wenn beide Seiten genau eine Möglichkeit haben:
 * die linke Seite hat genau eine rechte Kante, die rechte Seite genau eine linke, und ist sie selbst links, genau diese.
 */
export function uniqueMatches(edges: ReadonlyMap<string, readonly string[]>): Map<string, string> {
  const incoming = new Map<string, number>();
  for (const rights of edges.values()) {
    for (const right of new Set(rights)) incoming.set(right, (incoming.get(right) ?? 0) + 1);
  }
  const result = new Map<string, string>();
  for (const [left, rights] of edges) {
    const distinct = [...new Set(rights)];
    if (distinct.length !== 1) continue;
    const right = distinct[0]!;
    if (incoming.get(right) !== 1) continue;
    const back = edges.get(right);
    if (back !== undefined && (new Set(back).size !== 1 || !back.includes(left))) continue;
    result.set(left, right);
  }
  return result;
}

interface Stored {
  id: number;
  iban: string;
  booking_date: string;
  amount_cents: number;
  text: string;
  counterparty_iban: string | null;
}

// Buchungskandidat: Konto, Monat, Summe der Teilzeilen, nicht verknüpft und keine Korrektur.
const candidateQuery = `
  SELECT t.id AS transactionId, t.date AS date, t.text AS text, i.excel_nr AS excelNr
    FROM transactions t
    LEFT JOIN import_sources i ON i.transaction_id = t.id
   WHERE t.account_id = ?
     AND substr(t.date, 1, 7) = ?
     AND t.is_correction = 0
     AND (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) = ?
     AND NOT EXISTS (SELECT 1 FROM statement_sources s WHERE s.transaction_id = t.id)
   ORDER BY t.date, t.id`;

interface SplitLine extends BookingCandidate { cents: number; expression: string | null }

// Teilzeilen aller Buchungen eines Kontos und Monats.
const splitQuery = `
  SELECT t.id AS transactionId, t.date AS date, t.text AS text, i.excel_nr AS excelNr, l.amount_cents AS cents,
         l.expression AS expression
    FROM transactions t
    JOIN transaction_lines l ON l.transaction_id = t.id AND l.amount_cents <> 0
    LEFT JOIN import_sources i ON i.transaction_id = t.id
   WHERE t.account_id = ?
     AND substr(t.date, 1, 7) = ?
     AND t.is_correction = 0
   ORDER BY t.date, t.id, l.position`;

/** `amounts` ohne je ein Vorkommen aus `used`; null, wenn eines fehlt. */
function without(amounts: readonly number[], used: readonly number[]): number[] | null {
  const rest = [...amounts];
  for (const cents of used) {
    const index = rest.indexOf(cents);
    if (index < 0) return null;
    rest.splice(index, 1);
  }
  return rest;
}

/**
 * Beträge einer Buchung, zu denen noch ein Umsatz fehlt: nach Teilzeilen und nach den Gliedern ihrer Formeln.
 * Schon verknüpfte Umsätze zählen nicht mehr mit. Ohne Umsatz gilt nur eine Buchung aus mindestens zwei Beträgen.
 */
function missingAmounts(lines: readonly SplitLine[], linked: readonly number[], skipped: readonly number[]): number[][] {
  const plain = lines.map((l) => l.cents);
  const terms = lines.flatMap((l) => sumTerms(l.expression, l.cents) ?? [l.cents]).filter((c) => c !== 0);
  // Früher übersprungene Umsätze mit gleichem Betrag gelten als erledigt, im Zweifel bleibt eine Zeile neu.
  return (terms.length > plain.length ? [plain, terms] : [plain])
    .map((amounts) => without(amounts, linked))
    .filter((rest): rest is number[] => rest !== null)
    .map((rest) => skipped.reduce<number[]>((left, cents) => without(left, [cents]) ?? left, rest))
    .filter((rest) => rest.length >= (linked.length > 0 ? 1 : 2));
}

/**
 * Umsätze, die nur als Teilzeilen gebucht sind (z. B. Verkauf +10 und Kauf -10 in einer Excel-Zeile):
 * Eine Buchung gilt, wenn jede ihrer Teilzeilen genau einen offenen Umsatz mit gleichem Betrag hat und
 * keiner dieser Umsätze auch zu einer anderen Buchung passt. Die Umsätze werden dann nicht neu gebucht.
 * Auch Glieder zusammengerechneter Buchungen und fehlende Umsätze teilweise verknüpfter Buchungen gelten.
 */
function matchSplitLines(db: Db, rows: { row: StatementRow; accountId: number | null }[]): void {
  const query = db.prepare(splitQuery);
  const linkedQuery = db.prepare('SELECT amount_cents AS cents FROM statement_sources WHERE transaction_id = ?');
  // Früher als enthalten übersprungene Umsätze haben keinen Verweis auf ihre Buchung, nur Konto, Monat und Betrag.
  const skippedQuery = db.prepare(
    `SELECT s.amount_cents AS cents FROM statement_sources s JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE b.account_id = ? AND substr(s.booking_date, 1, 7) = ? AND s.transaction_id IS NULL AND s.skipped = 1`,
  );
  const groups = new Map<string, StatementRow[]>();
  for (const { row, accountId } of rows) {
    if (row.previous !== null || accountId === null || row.candidates.length > 0) continue;
    const key = `${accountId}|${row.bookingDate.slice(0, 7)}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  // Eine Buchung, die als Ganzes zu einer Zeile passt, steht für deren Umsatz und nicht zusätzlich für ihre Teile.
  const whole = new Set(rows.flatMap(({ row }) => row.candidates.map((c) => c.transactionId)));

  for (const [key, open] of groups) {
    const [accountId, month] = key.split('|') as [string, string];
    const skipped = (skippedQuery.all(Number(accountId), month) as { cents: number }[]).map((s) => s.cents);
    const bookings = new Map<number, SplitLine[]>();
    for (const line of query.all(Number(accountId), month) as SplitLine[]) {
      bookings.set(line.transactionId, [...(bookings.get(line.transactionId) ?? []), line]);
    }
    const fits: { booking: SplitLine; rows: StatementRow[] }[] = [];
    for (const lines of bookings.values()) {
      if (whole.has(lines[0]!.transactionId)) continue;
      const linked = (linkedQuery.all(lines[0]!.transactionId) as { cents: number }[]).map((s) => s.cents);
      for (const amounts of missingAmounts(lines, linked, skipped)) {
        // Je Betrag müssen genau so viele Umsätze offen sein, wie der Buchung fehlen.
        const covered = open.filter((row) => amounts.includes(row.cents));
        const complete = [...new Set(amounts)].every((cents) =>
          covered.filter((row) => row.cents === cents).length === amounts.filter((a) => a === cents).length);
        if (!complete) continue;
        fits.push({ booking: lines[0]!, rows: covered });
        break;
      }
    }
    for (const fit of fits) {
      if (fits.some((other) => other !== fit && other.rows.some((row) => fit.rows.includes(row)))) continue;
      const { transactionId, date, text, excelNr } = fit.booking;
      for (const row of fit.rows) {
        row.booking = 'skip';
        row.containedIn = { transactionId, date, text, excelNr };
      }
    }
  }
}

/** Buchungen, die zu einer Summe im Konto und Monat passen (siehe candidateQuery). */
export function bookingCandidates(db: Db, accountId: number, month: string, cents: number): BookingCandidate[] {
  return (db.prepare(candidateQuery).all(accountId, month, cents) as (BookingCandidate & { transactionId: number })[])
    .map(({ transactionId, date, text, excelNr }) => ({ transactionId, date, text, excelNr }));
}

/** Füllt candidates, booking und open je Zeile. Zeilen mit previous bleiben unberührt. */
export function matchBookings(db: Db, rows: { row: StatementRow; accountId: number | null }[]): void {
  const edges = new Map<string, string[]>();
  for (const { row, accountId } of rows) {
    if (row.previous !== null) continue;
    row.booking = 'new';
    row.open = [];
    row.candidates = accountId === null ? [] : bookingCandidates(db, accountId, row.bookingDate.slice(0, 7), row.cents);
    if (row.candidates.length > 0) edges.set(row.key, row.candidates.map((c) => `tx:${c.transactionId}`));
  }

  const matches = uniqueMatches(edges);
  for (const { row } of rows) {
    if (row.previous !== null || row.candidates.length === 0) continue;
    const match = matches.get(row.key);
    if (match !== undefined) {
      row.booking = { link: Number(match.slice('tx:'.length)) };
    } else {
      row.booking = null;
      row.open = ['booking'];
    }
  }
  matchSplitLines(db, rows);
}

// Seite eines möglichen Übertrags: Zeile der Sitzung oder gespeicherte Zeile mit Buchung.
interface Side { key: string; iban: string; date: string; cents: number; text: string; counterpartyIban: string | null }

/** Setzt partners, partner, ownTransfer und open. Gegenseitige Paare nur, wenn der Partner eindeutig ist. */
export function matchTransfers(db: Db, statements: PlannedStatement[], ownIbans: ReadonlySet<string>): void {
  const sessionSides: (Side & { row: StatementRow })[] = statements.flatMap((st) => st.rows
    .filter((row) => row.previous === null && row.containedIn === null)
    .map((row) => ({
      key: row.key, iban: st.iban, date: row.bookingDate, cents: row.cents, text: row.text,
      counterpartyIban: cleanIban(row.counterpartyIban), row,
    })));
  const stored = db.prepare(
    `SELECT s.id, b.iban AS iban, s.booking_date, s.amount_cents, COALESCE(s.counterparty, s.operation) AS text,
            s.counterparty_iban
       FROM statement_sources s JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE s.transaction_id IS NOT NULL AND s.transfer_source_id IS NULL AND b.iban IS NOT NULL
        AND (SELECT COUNT(*) FROM statement_sources o WHERE o.transaction_id = s.transaction_id) = 1`,
  ).all() as Stored[];
  const storedSides: Side[] = stored.map((s) => ({
    key: `source:${s.id}`, iban: s.iban, date: s.booking_date, cents: s.amount_cents, text: s.text,
    counterpartyIban: cleanIban(s.counterparty_iban),
  }));
  const sides = new Map<string, Side>([...sessionSides, ...storedSides].map((s) => [s.key, s]));

  const compatible = (a: Side, b: Side): boolean => {
    if (a.iban === b.iban || !ownIbans.has(a.iban) || !ownIbans.has(b.iban)) return false;
    if (a.cents !== -b.cents) return false;
    if (Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86_400_000 > TRANSFER_MAX_DAYS) return false;
    if (a.counterpartyIban !== null && a.counterpartyIban !== b.iban) return false;
    if (b.counterpartyIban !== null && b.counterpartyIban !== a.iban) return false;
    return true;
  };

  // Kanten gelten in beide Richtungen; Gegenüber sind Zeilen der Sitzung oder gespeicherte Zeilen.
  const edges = new Map<string, string[]>();
  const addEdge = (from: string, to: string): void => {
    const list = edges.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    edges.set(from, list);
  };
  for (const a of sessionSides) {
    for (const b of [...sessionSides, ...storedSides]) {
      if (a.key === b.key || !compatible(a, b)) continue;
      addEdge(a.key, b.key);
      addEdge(b.key, a.key);
    }
  }
  const matches = uniqueMatches(edges);

  for (const a of sessionSides) {
    const partnerKeys = edges.get(a.key) ?? [];
    a.row.partners = partnerKeys.map((key): PartnerCandidate => {
      const side = sides.get(key)!;
      return { key, iban: side.iban, date: side.date, text: side.text };
    });
    const partner = matches.get(a.key) ?? null;
    if (partner !== null && matches.get(partner) === a.key) {
      a.row.partner = partner;
      const other = sessionSides.find((s) => s.key === partner);
      if (other !== undefined) other.row.partner = a.key;
    } else if (partnerKeys.length > 0) {
      a.row.open.push('partner');
    }
  }

  // Eigener Übertrag: Gegenkonto ist ein anderes eigenes Konto oder ein Partner steht fest.
  for (const st of statements) {
    for (const row of st.rows) {
      const cp = cleanIban(row.counterpartyIban);
      row.ownTransfer = (cp !== null && cp !== st.iban && ownIbans.has(cp)) || row.partner !== null;
    }
  }
}
