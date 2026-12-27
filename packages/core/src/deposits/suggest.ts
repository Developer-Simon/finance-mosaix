import type { Db } from '../db/database';
import { addDays, closeDateOf, creditIsLinked, creditsOf, maturityOf, standBefore } from './calc';
import { OPEN_CENTS_SQL, sharesOf } from './shares';
import type { BookingShare } from './shares';
import { getDeposit, depositsByExcelName } from './store';
import type { DepositData, DepositRole } from './types';

export interface LinkCandidate { transactionId: number; date: string; text: string; accountId: number; cents: number; openCents: number; shares: (BookingShare & { name: string })[] }
/** shares: Vorschlag über mehrere Festgelder, mit dem Anteil jedes Festgelds. */
export interface LinkSuggestion { role: DepositRole; date: string; candidates: LinkCandidate[]; shares?: BookingShare[] }

interface BookingRow { id: number; date: string; text: string; account_id: number; cents: number }

const DAY_MS = 86_400_000;

/** Buchungen im Zeitraum mit offenem Rest, ohne Korrekturen. Betrag ist die Summe der Teilzeilen. */
function openBetween(db: Db, from: string, to: string): LinkCandidate[] {
  const rows = db.prepare(
    `SELECT t.id, t.date, t.text, t.account_id, COALESCE(SUM(l.amount_cents), 0) AS cents, ${OPEN_CENTS_SQL} AS open_cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.is_correction = 0 AND t.date BETWEEN ? AND ?
      GROUP BY t.id
     HAVING open_cents <> 0 AND open_cents * cents > 0`,
  ).all(from, to) as (BookingRow & { open_cents: number })[];
  return rows.map((r) => ({
    transactionId: r.id, date: r.date, text: r.text, accountId: r.account_id, cents: r.cents,
    openCents: r.open_cents, shares: sharesOf(db, r.id),
  }));
}

const dayDistance = (a: string, b: string): number =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

/** Sucht Buchungen von `before` Tagen vor bis `after` Tagen nach `anchor`, sortiert nach Abstand, dann Id. Der Betrag ist der offene Rest. */
function search(db: Db, anchor: string, before: number, after: number, matches: (cents: number) => boolean): LinkCandidate[] {
  return openBetween(db, addDays(anchor, -before), addDays(anchor, after))
    .filter((c) => matches(c.openCents))
    .sort((a, b) => dayDistance(a.date, anchor) - dayDistance(b.date, anchor) || a.transactionId - b.transactionId);
}

/** Festgelder desselben gemeinsamen Excel-Namens, die für die Rolle noch offen sind, samt dem eigenen. Leer, wenn der Name nicht geteilt ist. */
function siblingsFor(db: Db, data: DepositData, role: DepositRole): DepositData[] {
  const terms = data.deposit.terms!;
  const shared = db.prepare(
    `SELECT DISTINCT a.source_name AS name FROM deposit_aliases a
      WHERE a.deposit_id = ? AND (SELECT COUNT(*) FROM deposit_aliases b WHERE b.source_name = a.source_name COLLATE NOCASE) >= 2`,
  ).get(data.deposit.id) as { name: string } | undefined;
  if (!shared) return [];
  const maturity = maturityOf(terms);
  return depositsByExcelName(db, shared.name)
    .map((d) => getDeposit(db, d.id))
    .filter((m) => {
      const t = m.deposit.terms;
      if (t === null || closeDateOf(m) !== null || m.links.some((l) => l.role === role)) return false;
      return role === 'open'
        ? t.principalCents > 0 && t.start === terms.start
        : maturityOf(t) === maturity;
    });
}

/** Teilt einen Betrag nach Gewicht; der letzte Teil nimmt den Rest, damit die Summe stimmt. */
function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((acc, w) => acc + w, 0);
  const parts = weights.slice(0, -1).map((w) => Math.round((total * w) / sum));
  return [...parts, total - parts.reduce((acc, p) => acc + p, 0)];
}

/** Vorschläge für Buchungen, die zu einem Festgeld passen könnten. Nur Rollen mit mindestens einem Treffer. */
export function suggestLinks(db: Db, depositId: number): LinkSuggestion[] {
  const data = getDeposit(db, depositId);
  const { terms } = data.deposit;
  if (terms === null) return [];
  const suggestions: LinkSuggestion[] = [];
  const add = (role: DepositRole, date: string, candidates: LinkCandidate[], shares?: BookingShare[]): void => {
    if (candidates.length > 0) suggestions.push({ role, date, candidates, ...(shares ? { shares } : {}) });
  };

  // Anlage: exakt der Anlagebetrag, kurz um den Beginn. Ohne Einzeltreffer: der Summenvorschlag über geteilte Festgelder.
  if (terms.principalCents > 0 && !data.links.some((l) => l.role === 'open')) {
    const single = search(db, terms.start, 5, 14, (c) => c === -terms.principalCents);
    if (single.length > 0) {
      add('open', terms.start, single);
    } else {
      const group = siblingsFor(db, data, 'open');
      if (group.length >= 2) {
        const total = group.reduce((acc, m) => acc + m.deposit.terms!.principalCents, 0);
        const found = search(db, terms.start, 5, 14, (c) => c === -total);
        const shares = group.map((m) => ({ depositId: m.deposit.id, role: 'open' as const, cents: -m.deposit.terms!.principalCents }));
        add('open', terms.start, found, shares);
      }
    }
  }

  // Ausgezahlte Zinsen: je Jahrestag, ab 65 % der Gutschrift bis zur vollen Gutschrift.
  if (terms.mode === 'payout') {
    const close = closeDateOf(data);
    for (const credit of creditsOf(terms)) {
      if (creditIsLinked(data, credit) || (close !== null && credit.date > close)) continue;
      const low = Math.ceil((credit.cents * 65) / 100);
      add('interest', credit.date, search(db, credit.date, 5, 31, (c) => c >= low && c <= credit.cents));
    }
  }

  // Rückzahlung: vom Stand vor der Fälligkeit bis Stand plus letzte Gutschrift (Steuer abgezogen oder nicht).
  // Ohne Einzeltreffer: der Summenvorschlag, Anteile nach Stand plus letzter Gutschrift.
  const maturity = maturityOf(terms);
  if (maturity !== null && closeDateOf(data) === null) {
    const lastCredit = creditsOf(terms).at(-1)!.cents;
    const low = standBefore(data, maturity);
    const single = search(db, maturity, 5, 31, (c) => c >= low && c <= low + lastCredit);
    if (single.length > 0) {
      add('repayment', maturity, single);
    } else {
      const group = siblingsFor(db, data, 'repayment');
      if (group.length >= 2) {
        const weights = group.map((m) => standBefore(m, maturity) + creditsOf(m.deposit.terms!).at(-1)!.cents);
        const groupLow = group.reduce((acc, m) => acc + standBefore(m, maturity), 0);
        const groupHigh = weights.reduce((acc, w) => acc + w, 0);
        const found = search(db, maturity, 5, 31, (c) => c >= groupLow && c <= groupHigh);
        // Die Aufteilung richtet sich nach dem ersten Treffer.
        const parts = found.length > 0 ? allocate(found[0]!.openCents, weights) : [];
        const shares = found.length > 0
          ? group.map((m, i) => ({ depositId: m.deposit.id, role: 'repayment' as const, cents: parts[i]! }))
          : undefined;
        add('repayment', maturity, found, shares);
      }
    }
  }

  return suggestions;
}
