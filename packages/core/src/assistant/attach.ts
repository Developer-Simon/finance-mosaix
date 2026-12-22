import type { Db } from '../db/database';
import { NotFoundError } from '../errors';
import { listAccounts } from '../ledger/accounts.ts';
import type { StatementFile } from '../statements/accounts.ts';
import type { StatementPlan } from '../statements/plan.ts';
import type { AttachedRow } from './types';

// Institute, deren Zeilen Name und Zweck in der Gegenpartei zusammenführen.
const MERGING_INSTITUTIONS = new Set(['Trade Republic', 'Scalable Capital']);

/** Holt die Zeilen der Prüfung zu den Schlüsseln, in der Reihenfolge des Plans. Doppelte Schlüssel zählen einmal, abgeschaltete Gegenparteien entfallen. Unbekannte Schlüssel werfen NotFoundError ohne den Schlüssel in der Meldung. */
export function attachRows(db: Db, plan: StatementPlan, files: readonly StatementFile[], keys: readonly string[]): AttachedRow[] {
  const wanted = new Set(keys);
  const known = new Set(plan.statements.flatMap((st) => st.rows.map((row) => row.key)));
  if (keys.some((key) => !known.has(key))) throw new NotFoundError('The statement row was not found.');

  const off = new Set(
    (db.prepare("SELECT normalized FROM suggestion_rules WHERE kind = 'off'").all() as { normalized: string }[])
      .map((r) => r.normalized),
  );
  const accountNames = new Map(listAccounts(db).map((a) => [a.id, a.name]));
  const institutionByIban = new Map(files.flatMap((f) => f.statement.accounts.map((a) => [a.iban, a.institution] as const)));

  const rows: AttachedRow[] = [];
  for (const st of plan.statements) {
    const institution = institutionByIban.get(st.iban);
    const accountName = typeof st.account === 'number'
      ? (accountNames.get(st.account) ?? '')
      : st.account.slice('new:'.length);
    for (const row of st.rows) {
      if (!wanted.has(row.key) || off.has(row.party)) continue;
      wanted.delete(row.key);
      rows.push({
        key: row.key,
        counterparty: row.counterparty,
        operation: row.operation,
        purpose: row.purpose,
        cents: row.cents,
        date: row.bookingDate,
        accountName,
        mergedText: institution !== undefined && MERGING_INSTITUTIONS.has(institution) && row.counterparty !== null,
      });
    }
  }
  return rows;
}
