import type { Db } from '../db/database';
import { sourceCategory } from '../ledger/combineActions.ts';
import { partyKey } from '../suggestions/keywords.ts';
import type { StatementPlan, StatementRow } from './plan.ts';

export interface GroupSuggestion {
  id: string;                                   // Schlüssel der Zeilen, sortiert und mit '\n' verbunden
  keys: string[]; month: string; sourceMonth: string;
  text: string; sumCents: number; categories: Record<string, number | null>;
}

// Umsatz aus einem früheren Auszug mit Buchung.
interface Past { id: number; txId: number; date: string; month: string; cents: number; purpose: string; text: string; party: string }
// Buchung aus früheren Umsätzen, die mehrere Gegenparteien zusammenfasst.
interface Combo { key: string; parties: Set<string>; size: number; bookings: Past[][] }

const comboKey = (parties: readonly string[]) => [...parties].sort().join('\n');

/** Ordnet je Gegenpartei zu: gleicher Betrag, dann gleicher Zweck, dann nach Größe. */
function assign(rows: readonly StatementRow[], past: readonly Past[]): Map<StatementRow, Past> {
  const result = new Map<StatementRow, Past>();
  const free = new Set(past);
  const pass = (match: (row: StatementRow, p: Past) => boolean) => {
    for (const row of [...rows].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))) {
      if (result.has(row)) continue;
      const hit = [...free].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)).find((p) => p.party === row.party && match(row, p));
      if (hit) { result.set(row, hit); free.delete(hit); }
    }
  };
  pass((row, p) => row.cents === p.cents);
  pass((row, p) => row.purpose !== '' && row.purpose === p.purpose);
  pass(() => true);
  return result;
}

/** Schlägt je Auszug und Monat Buchungen vor, die früher aus denselben Gegenparteien kombiniert wurden. */
export function suggestGroups(db: Db, plan: StatementPlan): GroupSuggestion[] {
  const query = db.prepare(
    `SELECT s.id, s.transaction_id AS txId, s.booking_date AS date, s.amount_cents AS cents, s.purpose, s.counterparty,
            s.operation, t.text
       FROM statement_sources s JOIN transactions t ON t.id = s.transaction_id
       JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE b.iban = ? AND s.transfer_source_id IS NULL ORDER BY s.booking_date, s.id`,
  );
  const result: GroupSuggestion[] = [];
  for (const st of plan.statements) {
    const past = (query.all(st.iban) as (Omit<Past, 'month' | 'party'> & { counterparty: string | null; operation: string })[])
      .map((r): Past => ({ ...r, month: r.date.slice(0, 7), party: partyKey(r) }));
    const byTx = new Map<number, Past[]>();
    const partiesByMonth = new Map<string, Set<string>>();
    for (const p of past) {
      byTx.set(p.txId, [...(byTx.get(p.txId) ?? []), p]);
      partiesByMonth.set(p.month, (partiesByMonth.get(p.month) ?? new Set<string>()).add(p.party));
    }
    const combos = new Map<string, Combo>();
    for (const rows of byTx.values()) {
      if (rows.length < 2 || rows.some((r) => r.party === '')) continue;
      const parties = rows.map((r) => r.party);
      const key = comboKey(parties);
      const combo = combos.get(key) ?? { key, parties: new Set(parties), size: rows.length, bookings: [] };
      combo.bookings.push(rows);
      combos.set(key, combo);
    }
    const ordered = [...combos.values()].sort((a, b) => b.size - a.size || a.key.localeCompare(b.key));
    const open = st.rows.filter((r) => r.booking === 'new' && r.previous === null && r.partner === null && !r.ownTransfer && !r.suggestionsOff);
    const used = new Set<StatementRow>();
    for (const month of [...new Set(open.map((r) => r.bookingDate.slice(0, 7)))].sort()) {
      for (const combo of ordered) {
        const sourceMonth = [...partiesByMonth.keys()].sort().reverse()
          .find((m) => m < month && [...combo.parties].every((p) => partiesByMonth.get(m)!.has(p)));
        if (sourceMonth === undefined) continue;
        const template = combo.bookings.filter((rows) => rows[0]!.month === sourceMonth).at(-1);
        if (template === undefined) continue;
        const rows = open.filter((r) => !used.has(r) && r.bookingDate.startsWith(month) && combo.parties.has(r.party));
        if (comboKey(rows.map((r) => r.party)) !== combo.key) continue;
        for (const row of rows) used.add(row);
        const pairs = assign(rows, template);
        const keys = rows.map((r) => r.key);
        result.push({
          id: [...keys].sort().join('\n'), keys, month, sourceMonth, text: template[0]!.text,
          sumCents: rows.reduce((sum, r) => sum + r.cents, 0),
          categories: Object.fromEntries(rows.map((r) => [r.key, sourceCategory(db, pairs.get(r)!.id)])),
        });
      }
    }
  }
  return result;
}
