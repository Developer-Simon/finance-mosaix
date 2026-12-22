import type { Db } from '../db/database';
import { statementBalanceOp } from '../balances/actions.ts';
import { assertAccountChoices, proposeStatementAccounts, dropIgnored, type AccountChoices, type LedgerTarget, type StatementFile } from './accounts.ts';
import { listBankAccounts } from '../balances/bankAccounts.ts';
import { rememberedCategoryId, TRANSFER_CATEGORY } from '../ledger/metaCategory.ts';
import { matchBookings, matchTransfers } from './match.ts';
import { fingerprintOf } from './store.ts';
import type { StatementAccount, StatementLine } from './types.ts';
import { partyKey } from '../suggestions/keywords.ts';
import { disabledParties } from '../suggestions/rules.ts';
import type { Suggestion } from '../suggestions/types.ts';
import type { GroupSuggestion } from './groupSuggestions.ts';

export type BookingChoice = 'new' | 'skip' | { link: number };
export interface RowDecision { booking?: BookingChoice; partner?: string | null; text?: string; categoryId?: number | null }
export interface BookingCandidate { transactionId: number; date: string; text: string; excelNr: number | null }
/** Buchung, deren Teilzeilen zusammen mit anderen Umsätzen genau diesem Umsatz und den übrigen entsprechen. */
export type ContainingBooking = BookingCandidate;
export interface PartnerCandidate { key: string; iban: string; date: string; text: string }

// Eine Zeile der Vorschau. key = `${iban}|${fingerprint}|${occurrence}`.
export interface StatementRow extends StatementLine {
  key: string;
  previous: 'deleted' | 'skipped' | null;             // gespeichert, aber ohne Buchung
  sourceId: number | null;
  text: string;                                       // Gegenpartei, sonst Vorgang
  party: string;                                      // partyKey der Zeile, '' möglich
  suggestionsOff: boolean;                            // Gegenpartei ist abgeschaltet; nie bei leerem party
  suggestion: Suggestion;                             // Vorschlag; ohne attachSuggestions nur der Rohtext
  ownTransfer: boolean;
  candidates: BookingCandidate[];
  containedIn: ContainingBooking | null;              // Teilzeile einer Buchung: vorausgewählt als skip
  partners: PartnerCandidate[];
  booking: BookingChoice | null;
  partner: string | null;
  open: ('booking' | 'partner')[];                    // Entscheidung fehlt
}
export interface Gap { side: 'before' | 'after'; date: string; expectedCents: number; actualCents: number }
export interface MonthStand { month: string; cents: number; conflict: boolean }
export interface PlannedStatement {
  iban: string;
  name: string;
  fileName: string;
  from: string;
  to: string;
  account: LedgerTarget;                              // Buchungskonto der Zeilen
  rows: StatementRow[];
  duplicates: number;
  gaps: Gap[];
  stands: MonthStand[];
}
export interface StatementPlan { statements: PlannedStatement[]; omitted: string[]; transferCategoryId: number | null; groups?: GroupSuggestion[] }

// Zeitraum eines Auszugs für die Lückenprüfung.
interface Span { from: string; to: string; opening: number; closing: number }
interface StoredLine { id: number; transaction_id: number | null; skipped: number }

// Letzter Tag eines Monats (YYYY-MM).
function lastDay(month: string): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
}

function nextMonth(month: string): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 7);
}

/** Monatsstände: Anfang plus alle Umsätze mit Buchungstag bis zum Monatsletzten. Nur Monate, die der Auszug ganz abdeckt. */
export function monthStands(account: StatementAccount): { month: string; cents: number }[] {
  const stands: { month: string; cents: number }[] = [];
  const last = account.to.slice(0, 7);
  for (let month = account.from.slice(0, 7); month <= last; month = nextMonth(month)) {
    const end = lastDay(month);
    if (account.from > end || end > account.to) continue;
    const cents = account.lines
      .filter((l) => l.bookingDate <= end)
      .reduce((sum, l) => sum + l.cents, account.openingCents);
    stands.push({ month, cents });
  }
  return stands;
}

// Auszugsreihenfolge: from, dann IBAN, dann to und Dateiname für feste Gleichstände.
function compareStatements(a: { file: StatementFile; acc: StatementAccount }, b: { file: StatementFile; acc: StatementAccount }): number {
  return a.acc.from.localeCompare(b.acc.from)
    || a.acc.iban.localeCompare(b.acc.iban)
    || a.acc.to.localeCompare(b.acc.to)
    || a.file.fileName.localeCompare(b.file.fileName);
}

/** Plant die Auszüge: Zeilen mit Duplikaten, Lücken und Monatsständen. Wirft bei fehlender oder ungültiger Zuordnung. */
export function planStatements(db: Db, allFiles: StatementFile[], allChoices: AccountChoices): StatementPlan {
  const { files, choices } = dropIgnored(allFiles, allChoices);
  assertAccountChoices(db, files, choices);
  const proposals = proposeStatementAccounts(db, files);
  const byIban = new Map(proposals.map((p) => [p.iban, p]));
  const off = disabledParties(db);
  const storedLine = db.prepare(
    `SELECT s.id, s.transaction_id, s.skipped FROM statement_sources s
       JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE b.iban = ? AND s.fingerprint = ? AND s.occurrence = ?`,
  );
  const storedSpansOf = db.prepare(
    `SELECT s.period_from AS "from", s.period_to AS "to", s.opening_cents AS opening, s.closing_cents AS closing
       FROM statements s JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE b.iban = ?`,
  );
  const entries = files
    .flatMap((file) => file.statement.accounts.map((acc) => ({ file, acc })))
    .sort(compareStatements);
  const seen = new Set<string>();
  const sessionSpans = new Map<string, Span[]>();
  const statements: PlannedStatement[] = [];

  for (const { file, acc } of entries) {
    const proposal = byIban.get(acc.iban)!;
    const choice = choices[acc.iban];
    // Bekannte Zuordnung gewinnt gegen die gewählte Konto-ID.
    const account: LedgerTarget = proposal.settled ? proposal.account! : choice!.account;
    const bankId = proposal.bankAccountId
      ?? (choice !== undefined && 'bankAccountId' in choice.bank ? choice.bank.bankAccountId : null);

    // Zeilen: gebuchte Zeilen zählen nur als Duplikat, gespeicherte ohne Buchung kommen vorausgewählt als skip.
    const counts = new Map<string, number>();
    const rows: StatementRow[] = [];
    let duplicates = 0;
    for (const line of acc.lines) {
      const fingerprint = fingerprintOf(line);
      const occurrence = (counts.get(fingerprint) ?? 0) + 1;
      counts.set(fingerprint, occurrence);
      const key = `${acc.iban}|${fingerprint}|${occurrence}`;
      const stored = storedLine.get(acc.iban, fingerprint, occurrence) as StoredLine | undefined;
      if ((stored && stored.transaction_id !== null) || seen.has(key)) {
        duplicates += 1;
        seen.add(key);
        continue;
      }
      seen.add(key);
      const previous = stored ? (stored.skipped === 1 ? 'skipped' : 'deleted') : null;
      const party = partyKey({ counterparty: line.counterparty, operation: line.operation });
      rows.push({
        ...line,
        key,
        previous,
        sourceId: stored?.id ?? null,
        text: line.counterparty ? line.counterparty : line.operation,
        party,
        suggestionsOff: party !== '' && off.has(party),
        suggestion: { text: line.counterparty ? line.counterparty : line.operation, textSource: null, categoryId: null, categorySource: null },
        ownTransfer: false,
        candidates: [],
        containedIn: null,
        partners: [],
        booking: previous ? 'skip' : 'new',
        partner: null,
        open: [],
      });
    }

    // Lücken: Ende des früheren Auszugs gegen Anfang, Ende gegen Anfang des späteren. Die Lücke nach einem Auszug der Sitzung erscheint nur beim späteren.
    const stored = storedSpansOf.all(acc.iban) as Span[];
    const session = sessionSpans.get(acc.iban) ?? [];
    const gaps: Gap[] = [];
    const earlier = [...stored, ...session].filter((s) => s.to <= acc.from);
    const before = earlier.reduce<Span | undefined>((best, s) => (best === undefined || s.to > best.to ? s : best), undefined);
    if (before !== undefined && before.closing !== acc.openingCents) {
      gaps.push({ side: 'before', date: acc.from, expectedCents: before.closing, actualCents: acc.openingCents });
    }
    const later = stored.filter((s) => s.from >= acc.to);
    const after = later.reduce<Span | undefined>((best, s) => (best === undefined || s.from < best.from ? s : best), undefined);
    if (after !== undefined && acc.closingCents !== after.opening) {
      gaps.push({ side: 'after', date: acc.to, expectedCents: acc.closingCents, actualCents: after.opening });
    }
    sessionSpans.set(acc.iban, [...session, { from: acc.from, to: acc.to, opening: acc.openingCents, closing: acc.closingCents }]);

    // Monatsstand gilt als widersprüchlich, wenn ein Stand mit anderem Betrag schon gesetzt ist.
    const stands: MonthStand[] = monthStands(acc).map((stand) => ({
      ...stand,
      conflict: bankId !== null && statementBalanceOp(db, bankId, stand.month, stand.cents).conflict,
    }));

    statements.push({
      iban: acc.iban,
      name: acc.name,
      fileName: file.fileName,
      from: acc.from,
      to: acc.to,
      account,
      rows,
      duplicates,
      gaps,
      stands,
    });
  }

  // Buchungen zuerst, dann Überträge: die Paare brauchen die Buchungen der gespeicherten Zeilen.
  matchBookings(db, statements.flatMap((st) => st.rows.map((row) => ({
    row,
    accountId: typeof st.account === 'number' ? st.account : null,
  }))));
  const ownIbans = new Set([
    ...listBankAccounts(db).flatMap((b) => (b.iban ? [b.iban] : [])),
    ...statements.map((st) => st.iban),
  ]);
  matchTransfers(db, statements, ownIbans);

  return {
    statements,
    omitted: files.flatMap((file) => file.statement.omitted),
    transferCategoryId: rememberedCategoryId(db, TRANSFER_CATEGORY.key),
  };
}
