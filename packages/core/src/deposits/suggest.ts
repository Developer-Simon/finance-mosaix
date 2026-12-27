import type { Db } from '../db/database';
import { addDays, closeDateOf, creditIsLinked, creditsOf, maturityOf, standBefore } from './calc';
import { getDeposit } from './store';
import type { DepositRole } from './types';

export interface LinkCandidate { transactionId: number; date: string; text: string; accountId: number; cents: number }
export interface LinkSuggestion { role: DepositRole; date: string; candidates: LinkCandidate[] }

interface BookingRow { id: number; date: string; text: string; account_id: number; cents: number }

const DAY_MS = 86_400_000;

/** Unverknüpfte Buchungen im Zeitraum, ohne Korrekturen. Betrag ist die Summe der Teilzeilen. */
function unlinkedBetween(db: Db, from: string, to: string): LinkCandidate[] {
  const rows = db.prepare(
    `SELECT t.id, t.date, t.text, t.account_id, COALESCE(SUM(l.amount_cents), 0) AS cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.is_correction = 0 AND t.date BETWEEN ? AND ?
        AND t.id NOT IN (SELECT transaction_id FROM deposit_links)
      GROUP BY t.id`,
  ).all(from, to) as BookingRow[];
  return rows.map((r) => ({ transactionId: r.id, date: r.date, text: r.text, accountId: r.account_id, cents: r.cents }));
}

const dayDistance = (a: string, b: string): number =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

/** Sucht Buchungen von `before` Tagen vor bis `after` Tagen nach `anchor`, sortiert nach Abstand, dann Id. */
function search(db: Db, anchor: string, before: number, after: number, matches: (cents: number) => boolean): LinkCandidate[] {
  return unlinkedBetween(db, addDays(anchor, -before), addDays(anchor, after))
    .filter((c) => matches(c.cents))
    .sort((a, b) => dayDistance(a.date, anchor) - dayDistance(b.date, anchor) || a.transactionId - b.transactionId);
}

/** Vorschläge für Buchungen, die zu einem Festgeld passen könnten. Nur Rollen mit mindestens einem Treffer. */
export function suggestLinks(db: Db, depositId: number): LinkSuggestion[] {
  const data = getDeposit(db, depositId);
  const { terms } = data.deposit;
  if (terms === null) return [];
  const suggestions: LinkSuggestion[] = [];
  const add = (role: DepositRole, date: string, candidates: LinkCandidate[]): void => {
    if (candidates.length > 0) suggestions.push({ role, date, candidates });
  };

  // Anlage: exakt der Anlagebetrag, kurz um den Beginn.
  if (terms.principalCents > 0 && !data.links.some((l) => l.role === 'open')) {
    add('open', terms.start, search(db, terms.start, 5, 14, (c) => c === -terms.principalCents));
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
  const maturity = maturityOf(terms);
  if (maturity !== null && closeDateOf(data) === null) {
    const lastCredit = creditsOf(terms).at(-1)!.cents;
    const low = standBefore(data, maturity);
    add('repayment', maturity, search(db, maturity, 5, 31, (c) => c >= low && c <= low + lastCredit));
  }

  return suggestions;
}
